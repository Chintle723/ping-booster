export type TabId = "ping" | "system" | "audio";

export type ServerId = "singapore" | "hong_kong" | "tokyo";

export type GameId =
  | "roblox"
  | "valorant"
  | "lol"
  | "cs2"
  | "apex"
  | "pubg"
  | "genshin";

export interface ServerOption {
  id: ServerId;
  name: string;
  shortLabel: string;
  host: string;
  regionLabel: string;
}

export interface GameOption {
  id: GameId;
  name: string;
  genre: string;
  recommendedServer: ServerId;
  supportedServers: ServerId[];
  tag: string;
  portSpec: string;
  macosProcess: string;
  windowsProcess: string;
  glowColor: string;
}

export interface GameProcessStatus {
  gameId: string;
  processName: string;
  os: string;
  running: boolean;
  portSpec: string;
}

export interface ServerPing {
  id: ServerId;
  name: string;
  host: string;
  latencyMs: number | null;
  jitterMs: number | null;
  packetLossPct: number;
  successfulProbes: number;
  totalProbes: number;
  portUsed: number | null;
  status: "online" | "timeout";
  probeMode: string;
}

export interface RouteCandidate {
  id: ServerId;
  name: string;
  host: string;
  latencyMs: number | null;
  jitterMs: number | null;
  packetLossPct: number;
  score: number | null;
}

export interface BestRouteResult {
  bestServerId: ServerId;
  bestServerName: string;
  bestScore: number | null;
  candidates: RouteCandidate[];
}

export interface OptimizationItem {
  id: string;
  label: string;
  status: "applied" | "restored" | "already_optimal" | "requires_admin" | "skipped";
  detail: string;
}

export interface NetworkBoostStatus {
  active: boolean;
  os: string;
  dnsBeforeMs: number | null;
  dnsAfterMs: number | null;
  dnsSwitched: boolean;
  items: OptimizationItem[];
}

export interface BufferbloatResult {
  grade: string;
  idlePingMs: number | null;
  loadedPingMs: number | null;
  deltaMs: number | null;
  summary: string;
}

export type ConnectionState = "idle" | "optimizing" | "connected";

export interface ToastItem {
  id: string;
  title: string;
  description: string;
  commandHint?: string;
  variant: "warning" | "info" | "success";
}

export interface PingBatch {
  timestampMs: number;
  os: string;
  servers: ServerPing[];
}

export interface PingPoint {
  timestampMs: number;
  timeLabel: string;
  latencyMs: number | null;
}

export interface GamingModeStatus {
  enabled: boolean;
  os: string;
  pid: number | null;
  detail: string;
}

export interface MemoryOptimizeResult {
  os: string;
  totalMb: number | null;
  availableBeforeMb: number | null;
  availableAfterMb: number | null;
  freedMb: number | null;
  requiresElevation: boolean;
  detail: string;
}

export const SERVER_OPTIONS: ServerOption[] = [
  {
    id: "singapore",
    name: "Singapore (SEA)",
    shortLabel: "SG • SEA",
    host: "1.1.1.1",
    regionLabel: "SG-01 • Đông Nam Á",
  },
  {
    id: "tokyo",
    name: "Tokyo (JP)",
    shortLabel: "TYO • JP",
    host: "9.9.9.9",
    regionLabel: "JP-01 • Nhật Bản",
  },
  {
    id: "hong_kong",
    name: "Hong Kong (HK)",
    shortLabel: "HKG • HK",
    host: "8.8.8.8",
    regionLabel: "HK-01 • Hồng Kông",
  },
];

export const GAME_OPTIONS: GameOption[] = [
  {
    id: "roblox",
    name: "Roblox",
    genre: "Sandbox / Multiplayer",
    recommendedServer: "singapore",
    supportedServers: ["singapore", "tokyo", "hong_kong"],
    tag: "SEA • JP • HK",
    portSpec: "UDP 49152-65535",
    macosProcess: "RobloxPlayer",
    windowsProcess: "RobloxPlayerBeta.exe",
    glowColor: "from-red-600/30 to-rose-500/10",
  },
  {
    id: "valorant",
    name: "VALORANT",
    genre: "Tactical FPS",
    recommendedServer: "singapore",
    supportedServers: ["singapore", "hong_kong", "tokyo"],
    tag: "SG Direct",
    portSpec: "UDP 7000-8400",
    macosProcess: "VALORANT",
    windowsProcess: "VALORANT-Win64-Shipping.exe",
    glowColor: "from-rose-500/25 to-orange-500/10",
  },
  {
    id: "lol",
    name: "League of Legends",
    genre: "MOBA",
    recommendedServer: "singapore",
    supportedServers: ["singapore", "hong_kong", "tokyo"],
    tag: "SEA / SG",
    portSpec: "UDP 5000-5500",
    macosProcess: "LeagueofLegends",
    windowsProcess: "League of Legends.exe",
    glowColor: "from-sky-500/25 to-cyan-500/10",
  },
  {
    id: "cs2",
    name: "Counter-Strike 2",
    genre: "Competitive FPS",
    recommendedServer: "hong_kong",
    supportedServers: ["hong_kong", "singapore", "tokyo"],
    tag: "HK Low-Jitter",
    portSpec: "UDP 27015-27050",
    macosProcess: "cs2",
    windowsProcess: "cs2.exe",
    glowColor: "from-amber-500/25 to-yellow-500/10",
  },
  {
    id: "apex",
    name: "Apex Legends",
    genre: "Battle Royale",
    recommendedServer: "tokyo",
    supportedServers: ["tokyo", "singapore", "hong_kong"],
    tag: "Tokyo / SG",
    portSpec: "UDP 37000-38000",
    macosProcess: "r5apex",
    windowsProcess: "r5apex.exe",
    glowColor: "from-red-500/25 to-pink-500/10",
  },
  {
    id: "pubg",
    name: "PUBG: Battlegrounds",
    genre: "Battle Royale",
    recommendedServer: "singapore",
    supportedServers: ["singapore", "hong_kong", "tokyo"],
    tag: "AS Route",
    portSpec: "UDP 7000-7999",
    macosProcess: "TslGame",
    windowsProcess: "TslGame.exe",
    glowColor: "from-emerald-500/25 to-teal-500/10",
  },
  {
    id: "genshin",
    name: "Genshin Impact",
    genre: "Action RPG",
    recommendedServer: "tokyo",
    supportedServers: ["tokyo", "singapore", "hong_kong"],
    tag: "Asia Server",
    portSpec: "UDP 22101-22102",
    macosProcess: "GenshinImpact",
    windowsProcess: "GenshinImpact.exe",
    glowColor: "from-indigo-500/25 to-violet-500/10",
  },
];
