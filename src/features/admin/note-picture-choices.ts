import type { RoundNoteRow } from '../../domain/tournament/round-notes';
import type { NotePictureBox, NotePictureUse } from '../tournaments/note-pictures.shared';

/** A picture that can be put into a box, as the picker offers it. */
export interface NotePictureChoice {
  imageId: string;
  /** The first box that shows it, in the editor's words: "Round 4 · Game 1". */
  title: string;
  /** How many further boxes show it. */
  more: number;
}

/** The boxes of the editor, in its order, each with what the editor calls it. */
function editorBoxes(rows: RoundNoteRow[]): Array<NotePictureBox & { title: string }> {
  return rows.flatMap((row) => {
    const round = row.shown ?? row.name;
    const games = row.games.map((game) => ({
      roundName: row.name,
      slot: game.key,
      title: `${round} · ${game.label}`,
    }));
    return [{ roundName: row.name, slot: 'round', title: round }, ...games];
  });
}

/** One choice per picture in use, listed and named by the first of the editor's boxes that shows it. */
export function notePictureChoices(rows: RoundNoteRow[], uses: NotePictureUse[]): NotePictureChoice[] {
  const choices = new Map<string, NotePictureChoice>();
  for (const box of editorBoxes(rows)) {
    const use = uses.find(({ boxes }) =>
      boxes.some(({ roundName, slot }) => roundName === box.roundName && slot === box.slot),
    );
    if (!use || choices.has(use.imageId)) continue;
    choices.set(use.imageId, { imageId: use.imageId, title: box.title, more: use.boxes.length - 1 });
  }
  return [...choices.values()];
}
