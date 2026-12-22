/**
 * What the Custom bracket's parser and checks return, and the steps of a live graph edit: the value, or the message
 * that refuses the graph or the save. A file of its own, importing nothing, so that every graph file can name it
 * without an import loop. `round` is the round a refusal is about, set by the checks that know it.
 */
export type WaterfallParseResult<T> = { ok: true; value: T } | { ok: false; error: string; round?: string };

/** One mistake of a graph, and the round (or `Qual`) it is about, as the graph spells it. */
export interface GraphProblem {
  message: string;
  round?: string;
}

/** What the checks of a whole graph return: every problem found, `error` being the message of the first. */
export type WaterfallGraphResult<T> =
  { ok: true; value: T } | { ok: false; error: string; problems: GraphProblem[] };
