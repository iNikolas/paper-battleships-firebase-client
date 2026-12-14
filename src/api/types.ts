import type { Database } from "firebase/database";
import type { ActionType } from "../store/actions";
import type { Dispatch } from "react";
import type { User } from "firebase/auth";
import type { Firestore } from "firebase/firestore";
import type { SetAlertType } from "../context";

export interface SendType {
  type:
    | "create-game"
    | "cancel-game"
    | "join-game"
    | "ditch-game"
    | "ditch-game-request"
    | "get-user-photo-url";
  description?: string;
  host?: string;
  rivalName?: string;
  rivalUid?: string;
  authorUid?: string;
}

export interface LegacyGameRequestEntry {
  name: string;
  description: string;
  time: string;
}

export type LegacyGameRequestsList = Array<string | LegacyGameRequestEntry>;

export interface ParsedGameRequest extends LegacyGameRequestEntry {
  createdAt: number;
}

export interface ActiveSession {
  database: Database;
  firestore: Firestore;
  user: User;
  isConnected: boolean;
  setAlert: SetAlertType;
  dispatch: Dispatch<ActionType>;
  inFlightPhotos: Set<string>;
  cleanup: () => void;
}

export interface LegacyApi {
  webSocket: WebSocket | null;
  token: string | null;
  initialize(
    host: string,
    setAlert: SetAlertType,
    dispatch: Dispatch<ActionType>,
    onConnectionChange?: (isConnected: boolean) => void,
  ): void;
  doSend(object: SendType): void;
  dispose(): void;
}
