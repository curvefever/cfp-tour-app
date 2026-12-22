import type { GraphProblem } from '../../../domain/tournament/waterfall-parse-result';
import { QUAL_LABEL } from '../../../domain/tournament/waterfall-graph-text';
import {
  roomCountOf,
  waterfallFlowEdges,
  type WaterfallDraft,
} from '../../../domain/tournament/waterfall-draft';
import { Alert } from '../../../components/ui';
import { plural } from '../setup/plural';
import {
  describeFlowEdge,
  destinationColor,
  destinationName,
  emptySeatsNote,
  sourceName,
  type ShortRound,
} from './waterfall-format';

export type GraphStatus = { ok: true; shortRounds: ShortRound[] } | { ok: false; problems: GraphProblem[] };

interface StatusProps {
  draft: WaterfallDraft;
  /** Opens a round, or the standings entry (`Qual`), in the editor. */
  onSelect: (label: string) => void;
  status: GraphStatus;
  entrantCount: number | null;
  /** The graph is fed by a qualification table or a group stage, so `entrantCount` is the registered head count. */
  standingsSource: boolean;
  /** What the box says of a valid graph; null shows no box then. An error always shows. */
  okText?: string | null;
}

/** One mistake of the graph: a button that opens its round when the editor has an entry for it, else plain text. */
function ProblemLine({
  problem: { message, round },
  draft,
  onSelect,
}: Pick<StatusProps, 'draft' | 'onSelect'> & { problem: GraphProblem }) {
  const target = round === QUAL_LABEL && draft.qualRoutes === null ? undefined : round;
  if (target === undefined) return <li>{message}</li>;
  return (
    <li>
      <button
        className='w-full cursor-pointer text-left underline underline-offset-2 hover:no-underline max-[700px]:min-h-11'
        onClick={() => onSelect(target)}
        type='button'
      >
        {message}
      </button>
    </li>
  );
}

function GraphStatusBox({
  status,
  draft,
  onSelect,
  entrantCount,
  standingsSource,
  okText = 'Ready to generate.',
}: StatusProps) {
  if (!status.ok) {
    return (
      <Alert tone='danger'>
        <b>{plural(status.problems.length, 'thing')} to fix</b>
        <ul className='mt-1 space-y-1.5 text-xs'>
          {status.problems.map((problem, index) => (
            <ProblemLine draft={draft} key={index} onSelect={onSelect} problem={problem} />
          ))}
        </ul>
      </Alert>
    );
  }
  if (okText === null) return null;
  return (
    <Alert tone='success'>
      <b>{okText}</b>
      {status.shortRounds.length > 0 ? (
        <span className='mt-1 block text-xs'>{emptySeatsNote(status.shortRounds)}</span>
      ) : null}
      {entrantCount === null ? (
        <span className='mt-1 block text-xs'>
          {standingsSource
            ? 'Load a roster to also check the routed ranks against your registered players.'
            : 'Load a roster (and set "Advance to bracket") to also check the starting round against your entering players.'}
        </span>
      ) : null}
    </Alert>
  );
}

export function WaterfallSidePanel(statusProps: StatusProps) {
  const { draft } = statusProps;
  const edges = waterfallFlowEdges(draft);
  const roomsOfRound = (label: string) => {
    const round = draft.rounds.find((candidate) => candidate.label === label);
    return round ? roomCountOf(round) : 1;
  };

  return (
    <div className='min-w-0'>
      <GraphStatusBox {...statusProps} />

      <div className='mt-4 mb-2 first:mt-0 text-[0.72rem] font-semibold tracking-[0.12em] text-muted uppercase'>
        Where everyone goes
      </div>
      {edges.length === 0 ? <p className='text-sm text-muted'>Nothing routed yet.</p> : null}
      {edges.map((edge) => (
        <div className='flex items-baseline gap-2 py-0.5 text-sm' key={`${edge.from}>${edge.to}`}>
          <span
            className='size-2.5 flex-none rounded-sm'
            style={{ background: destinationColor(draft, edge.to) }}
          />
          <span>
            <b>{sourceName(edge.from, draft.standingsKind, draft.qualTable)}</b> → {destinationName(edge.to)}{' '}
            <span className='text-muted'>
              {edge.players} player{edge.players > 1 ? 's' : ''} ·{' '}
              {describeFlowEdge(edge, roomsOfRound(edge.from))}
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}
