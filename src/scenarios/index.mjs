import metamaskOpen from './metamask-open.mjs';
import kohakuRailgun from './kohaku-railgun.mjs';
import portfolioFat from './portfolio-fat.mjs';
import dappBurst from './dapp-burst.mjs';
import metamaskSend from './metamask-send.mjs';
import historyLookups from './history-lookups.mjs';
import metamaskIdle from './metamask-idle.mjs';
import realtimeHeads from './realtime-heads.mjs';
import replay from './replay.mjs';

export const SCENARIOS = Object.fromEntries(
  [metamaskOpen, kohakuRailgun, portfolioFat, dappBurst, metamaskSend, historyLookups, metamaskIdle, realtimeHeads, replay].map(s => [s.id, s]));
