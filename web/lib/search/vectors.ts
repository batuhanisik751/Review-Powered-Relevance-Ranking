/** Searches' words kept: 200 vectors of 384 floats are about 300 KB. */
const MAX_KEPT = 200;

/**
 * The query vectors this server made last, by model and the words embedded (decision F.31). The
 * same words again, with a filter on, on the next page or from a location, then need neither the
 * model nor a unit of the day's budget (budget.ts), which counts the searches that run it. In
 * memory only, and never a location: the key is ParsedQuery.matchText.
 */
export class QueryVectors {
  private readonly kept = new Map<string, Float32Array>(); // the last used at the end

  constructor(private readonly max = MAX_KEPT) {}

  get(model: string, words: string): Float32Array | undefined {
    const key = `${model} ${words}`;
    const vector = this.kept.get(key);
    if (vector) {
      this.kept.delete(key);
      this.kept.set(key, vector);
    }
    return vector;
  }

  set(model: string, words: string, vector: Float32Array): void {
    const key = `${model} ${words}`;
    this.kept.delete(key);
    this.kept.set(key, vector);
    if (this.kept.size > this.max) this.kept.delete(this.kept.keys().next().value!);
  }
}

/** This server's own. */
export const queryVectors = new QueryVectors();
