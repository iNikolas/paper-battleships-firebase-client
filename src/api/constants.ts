export const DEFAULT_PLAYER_NAME = "Player";
export const DESCRIPTION_MAX_LENGTH = 20;
export const SERVER_TIME_INTERVAL_MS = 1000;

export const PATHS = {
  connected: ".info/connected",
  serverTimeOffset: ".info/serverTimeOffset",
  online: "online",
  gameRequests: "gameRequests",
  ditchRequests: "ditchRequests",
} as const;

export const COLLECTIONS = {
  games: "games",
  statistic: "statistic",
  profile: "profile",
} as const;

export const INITIAL_STATISTIC = {
  gamesPlayed: 0,
  wins: 0,
};
