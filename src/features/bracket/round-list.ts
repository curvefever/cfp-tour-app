/** A ladder round's label: everything before " - Room <number>", then the number ("Round 7 - Room 12"). */
const LADDER_LABEL = /^(.*) - Room (\d+)$/;

/** "1–3", or "5" for a run of one or two (those are listed: a range needs three). */
function roomRuns(rooms: number[]): string[] {
  const runs: string[] = [];
  let start = 0;
  while (start < rooms.length) {
    let end = start;
    while (end + 1 < rooms.length && rooms[end + 1] === rooms[end] + 1) end += 1;
    if (end - start >= 2) runs.push(`${rooms[start]}–${rooms[end]}`);
    else for (let at = start; at <= end; at += 1) runs.push(String(rooms[at]));
    start = end + 1;
  }
  return runs;
}

/** "A", "A and B", "A, B and C". */
export function listOf(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** "Rooms 1 and 2", "Rooms 1, 3 and 5–13": the rooms of one ladder column, runs of three or more as ranges. */
function roomsText(prefix: string, rooms: number[]): string {
  const sorted = [...new Set(rooms)].sort((a, b) => a - b);
  return `${prefix} - Rooms ${listOf(roomRuns(sorted))}`;
}

/**
 * The names of the rounds a text lists, the rounds of a ladder column (labels that share everything before
 * " - Room <number>") made one name: ["Round 7 - Room 1", … "Round 7 - Room 13"] is ["Round 7 - Rooms 1–13"]. One such round
 * keeps its full name, any other label ("R6R", "Semi A", "Round 5 Upper") is untouched, and the names come in the order
 * of each group's first round. It reads the labels only.
 */
export function roundNames(labels: string[]): string[] {
  const groups = new Map<string, { rooms: number[]; label: string }>();
  const names: Array<string | { prefix: string }> = [];
  for (const label of labels) {
    const found = LADDER_LABEL.exec(label);
    if (!found) {
      names.push(label);
      continue;
    }
    const [, prefix, room] = found;
    const group = groups.get(prefix);
    if (group) {
      group.rooms.push(Number(room));
      continue;
    }
    groups.set(prefix, { rooms: [Number(room)], label });
    names.push({ prefix });
  }
  return names.map((name) => {
    if (typeof name === 'string') return name;
    const group = groups.get(name.prefix);
    if (!group) return '';
    return group.rooms.length === 1 ? group.label : roomsText(name.prefix, group.rooms);
  });
}

/** The rounds a text lists as one phrase: "R6R and R6L", "Round 7 - Rooms 1–13 and Semi A". */
export function roundList(labels: string[]): string {
  return listOf(roundNames(labels));
}
