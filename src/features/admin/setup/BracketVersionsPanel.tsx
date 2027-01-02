import { useMemo } from 'react';
import { Alert, Badge, Button, Input, SectionPanel, cn } from '../../../components/ui';
import { getGameFormat } from '../../../domain/tournament/formats';
import { loadedUnitCount } from '../../../domain/tournament/roster';
import { EditingTag } from '../../presence/EditingTag';
import { useTournamentApp } from '../../tournament/TournamentProvider';
import { bracketVersions, type VersionLine } from './bracket-versions';
import { NO_TYPED_COUNT, writtenBracketCount, type AppPlan } from './useAppPlan';
import { useSetupChange } from './useSetupChange';

type PlannedLine = Extract<VersionLine, { refused: null }>;

/** One figure of a line over its caption. */
function Figure({ caption, className, value }: { caption: string; className?: string; value: string }) {
  return (
    <span className='flex flex-col'>
      <span className={cn('text-sm font-bold whitespace-nowrap', className)}>{value}</span>
      <span className='text-[11px] whitespace-nowrap text-muted'>{caption}</span>
    </span>
  );
}

/** A thin bar per bracket round, as high as the units playing in it against the most any line has. */
function Shape({ players, most }: { players: number[]; most: number }) {
  return (
    <span
      aria-label={`Players per bracket round: ${players.join(', ')}`}
      className='col-span-full flex h-7 items-end gap-0.5 @min-[53rem]:col-span-1'
      role='img'
    >
      {players.map((count, index) => (
        <span
          className='w-1.5 rounded-t-[1px] bg-primary'
          key={index}
          style={{ height: `${(100 * count) / most}%` }}
          title={`${count}`}
        />
      ))}
    </span>
  );
}

const gamesTone = (met: boolean | null): string | undefined => {
  if (met === null) return undefined;
  return met ? 'text-cfp-green-text' : 'text-cfp-orange-text';
};

function Figures({ line, most }: { line: PlannedLine; most: number }) {
  return (
    <>
      <Figure caption='rounds in all' value={`${line.roundsInAll}`} />
      <Figure caption='in it' value={`${line.inBracket}`} />
      <Figure caption='out at the table' value={`${line.outAtTable}`} />
      <Figure caption='games' className={gamesTone(line.gamesMet)} value={line.gamesNote} />
      <Shape most={most} players={line.shape} />
    </>
  );
}

/**
 * One version: its name, its figures and "Use this". In a wide panel all in one row; in a narrow one the name and the
 * button, with the figures in a row under them and the bars in a row under those.
 */
function VersionRow({ line, most, onUse }: { line: VersionLine; most: number; onUse: () => void }) {
  return (
    <li
      className='border-b border-surface-hover px-4.5 py-2.5 last:border-b-0'
      data-levels={line.typed?.field === 'layeredLevels' ? line.typed.value : undefined}
      data-version={line.logic}
    >
      <div className='grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 @min-[53rem]:grid-cols-[minmax(0,1fr)_auto_5.5rem]'>
        <span className='flex flex-wrap items-center gap-2 text-sm font-semibold'>
          {line.name}
          {line.inUse ? <Badge tone='primary'>in use</Badge> : null}
          {line.suggestedBecause ? <Badge tone='success'>suggested</Badge> : null}
        </span>
        {line.refused === null ? (
          <span className='order-last col-span-2 grid grid-cols-[4.5rem_2.5rem_5.5rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 @min-[53rem]:order-none @min-[53rem]:col-span-1 @min-[53rem]:grid-cols-[4.5rem_3rem_6.5rem_6rem_6rem]'>
            <Figures line={line} most={most} />
          </span>
        ) : (
          <span className='order-last col-span-2 text-sm text-warning @min-[53rem]:order-none @min-[53rem]:col-span-1 @min-[53rem]:w-[28rem]'>
            {line.refused}
          </span>
        )}
        <span className='justify-self-end'>
          {line.inUse ? null : (
            <Button aria-label={`Use this: ${line.name}`} onClick={onUse} size='sm'>
              Use this
            </Button>
          )}
        </span>
      </div>
      {line.suggestedBecause ? <p className='mt-1 text-xs text-muted'>{line.suggestedBecause}</p> : null}
      {line.refused === null && line.flags.length > 0 ? (
        <ul className='mt-1 flex flex-col text-xs text-warning'>
          {line.flags.map((flag) => (
            <li key={flag}>{flag}</li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** "Games in all (optional)": the games the whole tournament should take, for the brackets that can change their length. */
function GamesTargetField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className='flex items-center gap-2 text-[13px] text-muted' htmlFor='cfg-games-target'>
      <span>
        Games in all (optional)
        <EditingTag field='gamesTarget' />
      </span>
      <Input
        className='w-20'
        id='cfg-games-target'
        max='60'
        min='1'
        onChange={(e) => onChange(e.target.value)}
        placeholder='any'
        type='number'
        value={value}
      />
    </label>
  );
}

/**
 * The brackets the app can write for this form and head count, side by side, when there are at least two: what each
 * takes, which one is suggested and why, and "Use this" to choose one. The chosen one's own panel, with its rooms, is
 * below. Nothing is chosen by itself.
 */
export function BracketVersionsPanel({
  appPlan = NO_TYPED_COUNT,
}: {
  appPlan?: Pick<AppPlan, 'count' | 'tooMany'>;
}) {
  const { state, setup } = useTournamentApp();
  const change = useSetupChange();
  const count = writtenBracketCount(loadedUnitCount(state) || null, appPlan);
  // Planning is the dear part: once for each form and head count.
  const versions = useMemo(() => bracketVersions(setup, count), [setup, count]);
  if (!versions) return null;
  const units = getGameFormat(setup.gameFormat)?.unitLabelPlural ?? 'Players';
  const title = count === null ? 'VERSIONS' : `VERSIONS FOR ${count} ${units.toUpperCase()}`;
  const lines = versions.kind === 'ready' ? versions.lines : [];
  const most = Math.max(1, ...lines.flatMap((line) => (line.refused === null ? line.shape : [])));
  return (
    <SectionPanel
      actions={
        <GamesTargetField onChange={(value) => change('gamesTarget', value)} value={setup.gamesTarget} />
      }
      padded={false}
      title={title}
    >
      <div className='@container' id='bracket-versions'>
        {versions.gamesRefusal ? (
          <div className='px-4.5 pt-3'>
            <Alert tone='danger'>{versions.gamesRefusal}</Alert>
          </div>
        ) : null}
        {versions.kind === 'waiting' ? (
          <p className='px-4.5 py-3 text-sm text-muted'>{versions.message}</p>
        ) : (
          <ul>
            {lines.map((line) => (
              <VersionRow
                key={`${line.logic}${line.typed?.field ?? ''}${line.typed?.value ?? ''}`}
                line={line}
                most={most}
                onUse={() => {
                  change('scheduleLogic', line.logic);
                  if (line.typed) change(line.typed.field, line.typed.value);
                }}
              />
            ))}
          </ul>
        )}
      </div>
    </SectionPanel>
  );
}
