import {
  roomCountOf,
  waterfallFlowEdges,
  type WaterfallDraft,
} from '../../../domain/tournament/waterfall-draft';
import { Alert } from '../../../components/ui';
import { describeFlowEdge, destinationColor, destinationName, sourceName } from './waterfall-format';

export type GraphStatus = { ok: true } | { ok: false; error: string };

interface StatusProps {
  status: GraphStatus;
  entrantCount: number | null;
  /** The graph is fed by a qualification table or a group stage, so `entrantCount` is the registered head count. */
  standingsSource: boolean;
  /** What the box says of a valid graph; null shows no box then. An error always shows. */
  okText?: string | null;
}

function GraphStatusBox({
  status,
  entrantCount,
  standingsSource,
  okText = 'Ready to generate.',
}: StatusProps) {
  if (!status.ok) {
    return (
      <Alert tone='danger'>
        <b>Next thing to fix</b>
        <span className='mt-1 block text-xs'>{status.error}</span>
      </Alert>
    );
  }
  if (okText === null) return null;
  return (
    <Alert tone='success'>
      <b>{okText}</b>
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

export function WaterfallSidePanel({ draft, ...statusProps }: StatusProps & { draft: WaterfallDraft }) {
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
