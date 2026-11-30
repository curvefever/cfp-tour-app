import type { UpperLowerRoomLines } from './upper-lower-summary';

/** An upper and lower bracket listed: the rooms of its two sides, then a line per round. The Setup panel and the card for a new plan show it. */
export function UpperLowerRoomList({ rooms, rounds }: UpperLowerRoomLines) {
  return (
    <>
      <p className='mb-3 text-sm'>{rooms}</p>
      <ul className='flex flex-col gap-1.5'>
        {rounds.map((round) => (
          <li className='flex flex-col text-sm' key={round.name}>
            <span>
              <b>{round.name}</b> <span className='text-muted'>· {round.rooms}</span>
            </span>
            <span className='text-muted'>{round.goes}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
