import { getAuth } from "firebase/auth";
import type { User } from "firebase/auth";
import {
  get,
  getDatabase,
  onDisconnect,
  onValue,
  push,
  ref,
  remove,
  runTransaction as runRtdbTransaction,
  serverTimestamp as rtdbServerTimestamp,
  set,
} from "firebase/database";
import type {
  Database,
  DatabaseReference,
  DataSnapshot,
  Unsubscribe,
} from "firebase/database";
import {
  doc,
  getDoc,
  getFirestore,
  runTransaction as runFirestoreTransaction,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import type { Firestore } from "firebase/firestore";

import type { SetAlertType } from "../context";
import { Actions } from "../store/actions";
import { app } from "../app/firebaseConfig";
import type {
  ActiveSession,
  ParsedGameRequest,
  LegacyGameRequestsList,
  LegacyApi,
} from "./types";
import {
  DEFAULT_PLAYER_NAME,
  DESCRIPTION_MAX_LENGTH,
  PATHS,
  COLLECTIONS,
  INITIAL_STATISTIC,
  SERVER_TIME_INTERVAL_MS,
} from "./constants";

let session: ActiveSession | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getDisplayName(user: User): string {
  return user.displayName ?? user.email ?? DEFAULT_PLAYER_NAME;
}

function reportError(setAlert: SetAlertType, error: unknown): void {
  const message =
    error instanceof Error ? error.message : "Something went wrong.";
  setAlert({ show: true, severity: "error", message });
}

function parseGameRequest(raw: unknown): ParsedGameRequest | null {
  if (!isRecord(raw) || typeof raw.description !== "string") return null;
  const hasTimestamp = typeof raw.createdAt === "number";
  return {
    name: typeof raw.name === "string" ? raw.name : DEFAULT_PLAYER_NAME,
    description: raw.description,
    createdAt: hasTimestamp ? Number.parseInt(String(raw.createdAt)) : 0,
    time: new Date(
      hasTimestamp ? Number.parseInt(String(raw.createdAt)) : Date.now(),
    ).toISOString(),
  };
}

function parseOnlineSnapshot(snapshot: DataSnapshot): string[] {
  const online: string[] = [];
  snapshot.forEach((child) => {
    if (child.key && child.exists()) {
      online.push(child.key);
    }
  });
  return online;
}

function parseGameRequestsSnapshot(
  snapshot: DataSnapshot,
): LegacyGameRequestsList {
  const items: Array<{ uid: string; request: ParsedGameRequest }> = [];
  snapshot.forEach((child) => {
    if (!child.key) return;
    const raw: unknown = child.val();
    const request = parseGameRequest(raw);
    if (request) {
      items.push({ uid: child.key, request });
    }
  });

  items.sort((a, b) => a.request.createdAt - b.request.createdAt);

  const flat: LegacyGameRequestsList = [];
  for (const { uid, request } of items) {
    flat.push(uid, {
      name: request.name,
      description: request.description,
      time: request.time,
    });
  }
  return flat;
}

function extractRivalUid(data: unknown): string | null {
  if (!isRecord(data)) return null;
  if (typeof data.host === "string" && data.host.length > 0) return data.host;
  if (typeof data.client === "string" && data.client.length > 0) {
    return data.client;
  }
  return null;
}

async function handleCreateGame(
  database: Database,
  user: User,
  description: string,
): Promise<void> {
  const trimmed = description.trim();
  if (!trimmed || trimmed.length > DESCRIPTION_MAX_LENGTH) {
    throw new Error(
      `Description must be between 1 and ${DESCRIPTION_MAX_LENGTH} characters.`,
    );
  }

  const requestRef = ref(database, `${PATHS.gameRequests}/${user.uid}`);
  await onDisconnect(requestRef).remove();
  await set(requestRef, {
    hostUid: user.uid,
    name: getDisplayName(user),
    hostPhotoUrl: user.photoURL ?? null,
    description: trimmed,
    createdAt: rtdbServerTimestamp(),
  });
}

async function handleCancelGame(
  database: Database,
  uid: string,
): Promise<void> {
  const requestRef = ref(database, `${PATHS.gameRequests}/${uid}`);
  await onDisconnect(requestRef).cancel();
  await remove(requestRef);
}

async function handleJoinGame(
  database: Database,
  firestore: Firestore,
  joiner: User,
  hostUid: string,
  rivalName: string,
): Promise<void> {
  if (hostUid === joiner.uid) {
    throw new Error("You cannot join your own game.");
  }

  const requestRef = ref(database, `${PATHS.gameRequests}/${hostUid}`);
  const claim: { request: ParsedGameRequest | null } = { request: null };

  const txResult = await runRtdbTransaction(requestRef, (current: unknown) => {
    claim.request = parseGameRequest(current);
    return null;
  });

  if (!txResult.committed || !claim.request) {
    throw new Error("This game request is no longer available.");
  }

  const isHostMoving = Math.random() < 0.5;
  const joinerName = getDisplayName(joiner);
  const hostDisplayName = rivalName || claim.request.name;

  await runFirestoreTransaction(firestore, async (transaction) => {
    const hostRef = doc(firestore, COLLECTIONS.games, hostUid);
    const clientRef = doc(firestore, COLLECTIONS.games, joiner.uid);
    const hostStatRef = doc(firestore, COLLECTIONS.statistic, hostUid);
    const clientStatRef = doc(firestore, COLLECTIONS.statistic, joiner.uid);

    const [hostSnap, clientSnap, hostStatSnap, clientStatSnap] =
      await Promise.all([
        transaction.get(hostRef),
        transaction.get(clientRef),
        transaction.get(hostStatRef),
        transaction.get(clientStatRef),
      ]);

    if (hostSnap.exists() || clientSnap.exists()) {
      throw new Error("One of the players is already in a match.");
    }

    if (!hostStatSnap.exists()) {
      transaction.set(hostStatRef, INITIAL_STATISTIC);
    }
    if (!clientStatSnap.exists()) {
      transaction.set(clientStatRef, INITIAL_STATISTIC);
    }

    transaction.set(hostRef, {
      host: null,
      client: joiner.uid,
      rivalName: joinerName,
      isEditable: true,
      isMoving: isHostMoving,
    });

    transaction.set(clientRef, {
      host: hostUid,
      client: null,
      rivalName: hostDisplayName,
      isEditable: true,
      isMoving: !isHostMoving,
    });
  });
}

async function handleDitchGame(
  database: Database,
  firestore: Firestore,
  uid: string,
): Promise<void> {
  const ownGameRef = doc(firestore, COLLECTIONS.games, uid);
  const ownGameSnap = await getDoc(ownGameRef);
  const ownGameData: unknown = ownGameSnap.data();
  const rivalUid = extractRivalUid(ownGameData);

  const batch = writeBatch(firestore);
  batch.delete(ownGameRef);
  if (rivalUid) {
    batch.delete(doc(firestore, COLLECTIONS.games, rivalUid));
  }
  await batch.commit();

  const cleanups: Promise<void>[] = [
    remove(ref(database, `${PATHS.ditchRequests}/${uid}`)),
  ];
  if (rivalUid) {
    cleanups.push(
      remove(ref(database, `${PATHS.ditchRequests}/${rivalUid}`)).catch(
        () => undefined,
      ),
    );
  }
  await Promise.all(cleanups);
}

async function handleRequestDitchGame(
  database: Database,
  firestore: Firestore,
  uid: string,
  rivalUid: string,
): Promise<void> {
  const rivalOnlineSnap = await get(
    ref(database, `${PATHS.online}/${rivalUid}`),
  );

  if (rivalOnlineSnap.exists()) {
    const ditchRef = ref(database, `${PATHS.ditchRequests}/${rivalUid}`);
    await onDisconnect(ditchRef).remove();
    await set(ditchRef, {
      fromUid: uid,
      createdAt: rtdbServerTimestamp(),
    });
    return;
  }

  await handleDitchGame(database, firestore, uid);
}

async function handleGetUserPhotoUrl(
  current: ActiveSession,
  authorUid: string,
): Promise<void> {
  if (!authorUid || current.inFlightPhotos.has(authorUid)) return;
  current.inFlightPhotos.add(authorUid);

  try {
    const snap = await getDoc(
      doc(current.firestore, COLLECTIONS.profile, authorUid),
    );
    if (session !== current) return;

    const data: unknown = snap.data();
    if (
      isRecord(data) &&
      typeof data.photoURL === "string" &&
      data.photoURL.length > 0
    ) {
      current.dispatch({
        type: Actions.CACHE_USERS_PHOTO_URL,
        payload: { photoURL: data.photoURL, authorUid },
      });
    }
  } finally {
    current.inFlightPhotos.delete(authorUid);
  }
}

const API: LegacyApi = {
  webSocket: null,
  token: null,

  initialize(_, setAlert, dispatch, onConnectionChange) {
    if (!this.token) {
      throw new Error("API can not be initialized without auth token");
    }

    this.dispose();

    const user = getAuth(app).currentUser;
    if (!user) {
      reportError(
        setAlert,
        new Error("API can not be initialized without an authenticated user"),
      );
      return;
    }

    const database = getDatabase(app);
    const firestore = getFirestore(app);
    const userConnectionsRef = ref(database, `${PATHS.online}/${user.uid}`);
    const ditchRef = ref(database, `${PATHS.ditchRequests}/${user.uid}`);

    let disposed = false;
    let hasConnectedOnce = false;
    let attemptId = 0;
    let serverTimeOffset = 0;
    let activeConnectionRef: DatabaseReference | null = null;
    const unsubscribers: Unsubscribe[] = [];

    const clearConnection = (
      target: DatabaseReference | null,
      silent: boolean,
    ) => {
      if (!target) return;
      const onError = silent
        ? () => undefined
        : (error: unknown) => reportError(setAlert, error);
      void onDisconnect(target).cancel().catch(onError);
      void remove(target).catch(onError);
    };

    const registerConnection = async () => {
      const currentAttempt = ++attemptId;
      const connectionRef = push(userConnectionsRef);

      await onDisconnect(connectionRef).remove();
      if (disposed || currentAttempt !== attemptId) {
        await onDisconnect(connectionRef)
          .cancel()
          .catch(() => undefined);
        return;
      }

      const previous = activeConnectionRef;
      activeConnectionRef = connectionRef;
      clearConnection(previous, true);

      await set(connectionRef, true);
      if (disposed || currentAttempt !== attemptId) {
        if (activeConnectionRef === connectionRef) {
          activeConnectionRef = null;
        }
        clearConnection(connectionRef, true);
      }
    };

    const clockTimer: ReturnType<typeof setInterval> = setInterval(() => {
      if (disposed) return;
      dispatch({
        type: Actions.SYNCHRONIZE_GAME_TIME_WITH_SERVER,
        payload: Date.now() + serverTimeOffset,
      });
    }, SERVER_TIME_INTERVAL_MS);

    const activeSession: ActiveSession = {
      database,
      firestore,
      user,
      isConnected: false,
      setAlert,
      dispatch,
      inFlightPhotos: new Set<string>(),
      cleanup: () => {
        disposed = true;
        attemptId += 1;
        clearInterval(clockTimer);
        unsubscribers.forEach((unsubscribe) => unsubscribe());
        clearConnection(activeConnectionRef, true);
        activeConnectionRef = null;
      },
    };

    session = activeSession;

    void setDoc(
      doc(firestore, COLLECTIONS.profile, user.uid),
      {
        displayName: getDisplayName(user),
        photoURL: user.photoURL ?? null,
      },
      { merge: true },
    ).catch((error: unknown) => {
      if (!disposed) reportError(setAlert, error);
    });

    const onListenerError = (error: Error) => {
      if (!disposed) reportError(setAlert, error);
    };

    unsubscribers.push(
      onValue(
        ref(database, PATHS.connected),
        (snapshot) => {
          if (disposed) return;
          const isConnected = snapshot.val() === true;
          activeSession.isConnected = isConnected;
          onConnectionChange?.(isConnected);

          if (isConnected) {
            hasConnectedOnce = true;
            setAlert({
              show: true,
              severity: "info",
              message: "CONNECTED TO FIREBASE SERVER!",
            });
            void registerConnection().catch(onListenerError);
            return;
          }

          attemptId += 1;
          activeConnectionRef = null;
          if (hasConnectedOnce) {
            setAlert({
              show: true,
              severity: "error",
              message: "DISCONNECTED FROM FIREBASE SERVER!",
            });
          }
        },
        onListenerError,
      ),
      onValue(ref(database, PATHS.serverTimeOffset), (snapshot) => {
        if (disposed) return;
        const value: unknown = snapshot.val();
        if (typeof value === "number") {
          serverTimeOffset = value;
          dispatch({
            type: Actions.SYNCHRONIZE_GAME_TIME_WITH_SERVER,
            payload: Date.now() + serverTimeOffset,
          });
        }
      }),
      onValue(
        ref(database, PATHS.online),
        (snapshot) => {
          if (disposed) return;
          dispatch({
            type: Actions.UPDATE_LOBBY_STATE,
            payload: { online: parseOnlineSnapshot(snapshot) },
          });
        },
        onListenerError,
      ),
      onValue(
        ref(database, PATHS.gameRequests),
        (snapshot) => {
          if (disposed) return;
          dispatch({
            type: Actions.UPDATE_LOBBY_STATE,
            payload: { gameRequests: parseGameRequestsSnapshot(snapshot) },
          });
        },
        onListenerError,
      ),
      onValue(
        ditchRef,
        (snapshot) => {
          if (disposed || !snapshot.exists()) return;
          dispatch({ type: Actions.SHOW_DITCH_GAME_REQUEST });
          void remove(ditchRef).catch(onListenerError);
        },
        onListenerError,
      ),
    );
  },

  doSend(object) {
    if (!session || !session.isConnected) return;

    const current = session;
    const run = async (): Promise<void> => {
      switch (object.type) {
        case "create-game":
          if (typeof object.description === "string") {
            await handleCreateGame(
              current.database,
              current.user,
              object.description,
            );
          }
          return;
        case "cancel-game":
          await handleCancelGame(current.database, current.user.uid);
          return;
        case "join-game":
          if (typeof object.host === "string") {
            const rivalName =
              typeof object.rivalName === "string" ? object.rivalName : "";
            await handleJoinGame(
              current.database,
              current.firestore,
              current.user,
              object.host,
              rivalName,
            );
          }
          return;
        case "ditch-game":
          await handleDitchGame(
            current.database,
            current.firestore,
            current.user.uid,
          );
          return;
        case "ditch-game-request":
          if (typeof object.rivalUid === "string") {
            await handleRequestDitchGame(
              current.database,
              current.firestore,
              current.user.uid,
              object.rivalUid,
            );
          }
          return;
        case "get-user-photo-url":
          if (typeof object.authorUid === "string") {
            await handleGetUserPhotoUrl(current, object.authorUid);
          }
          return;
      }
    };

    void run().catch((error: unknown) => {
      reportError(current.setAlert, error);
    });
  },

  dispose() {
    if (!session) return;
    const active = session;
    session = null;
    active.cleanup();
  },
};

export default API;
