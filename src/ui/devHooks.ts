import { legalPlacements, legalMoves, allCubeMoves, applyFullTurn } from '../core/game';
import { parseSave } from '../core/save';
import type { Step1Action } from '../core/types';
import { rankingPeriod } from '../core/online';
import { breakServerLink, previewRoom } from './online';
import { NetError, type NetErrorCode } from './onlineApi';
import { previewConfig } from './onlineStandIn';
import { showNetError } from './onlineWindows';
import { tcUsed } from './play/clock';
import { refresh } from './play/flow';
import { cancelCpu } from './play/opponent';
import { oppDropUntil, selfDropUntil } from './play/room';
import { ui } from './play/screen';
import { busy, gs, isOppTurn, match, mySide, phase, putGame, reviewing, reviewUntil } from './play/session';
import { doCubeMove, doMove, doPlace } from './play/turn';

/** Development builds: knobs for trying the online screens without a server. */
export function devHooks(): void {
  if (!import.meta.env.DEV) return;
  (window as unknown as { __cube6: unknown }).__cube6 = {
    net: previewConfig,
    /** A connection drops (true) or comes back (false). With a real server only your own breaks (and comes back by itself). */
    dropOpponent: (on = true): void => previewRoom()?.debugDrop('opp', on),
    dropSelf: (on = true): void => {
      const room = previewRoom();
      if (room) room.debugDrop('self', on);
      else if (on) breakServerLink();
    },
    /** What the game on screen looks like (for test scripts). */
    view: (): object => ({
      me: mySide(), ply: gs.ply, status: gs.status, reason: gs.winReason ?? null, current: gs.current, phase, busy,
      oppTurn: isOppTurn(), reviewing, reviewUntil: reviewUntil > 0, oppDrop: oppDropUntil > 0, selfDrop: selfDropUntil > 0,
      clock: match.mode === 'online' ? { left: { ...match.clock.left }, used: Math.round(tcUsed(match.clock)) } : null,
      result: document.querySelector('.result-modal .result-title')?.textContent ?? null,
    }),
    /** Plays one of your turns: the first legal one that does not end the game at once (or any, if none). */
    autoTurn: async (): Promise<boolean> => {
      if (!ui || busy || gs.status !== 'playing' || isOppTurn() || phase !== 'step1') return false;
      const s = gs;
      const s1s: Step1Action[] = legalPlacements(s).map(index => ({ kind: 'place', index }) as Step1Action);
      if (!s1s.length) for (const m of legalMoves(s)) s1s.push({ kind: 'move', from: m.from, to: m.to });
      const keep = s1s.flatMap(step1 => allCubeMoves().map(cube => ({ step1, cube })))
        .find(x => applyFullTurn(s, x.step1, x.cube).status === 'playing');
      const pick = keep ?? (s1s.length ? { step1: s1s[0], cube: allCubeMoves()[0] } : null);
      if (!pick) return false;
      if (pick.step1.kind === 'place') await doPlace(pick.step1.index);
      else await doMove(pick.step1.from, pick.step1.to);
      await doCubeMove(pick.cube);
      return true;
    },
    /** Your opponent presses 降参. */
    oppResign: (): void => previewRoom()?.debugResign(),
    netError: (code: NetErrorCode): void =>
      showNetError(new NetError(code, code === 'paused' ? rankingPeriod('daily', Date.now()).end : null), () => undefined),
    /** Puts a saved position (the cube6-save format) into the online game in progress (stand-in rooms only). */
    loadPosition: (raw: unknown): boolean => {
      const s = parseSave(raw);
      const room = previewRoom();
      if (!s || !ui || match.mode !== 'online' || busy || !room) return false;
      room.debugLoad(s.gameState);
      cancelCpu();
      putGame({ ...s, history: [] });
      refresh();
      return true;
    },
  };
}
