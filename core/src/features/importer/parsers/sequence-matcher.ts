// NOTE: currently unused — nothing in core/src imports this.
// Minimal TS port of Python's difflib.SequenceMatcher — only the parts
// the removed clean_creators.py's find_near_duplicates() used: ratio(),
// quick_ratio(), real_quick_ratio(), set_seq1/set_seq2. No junk/autojunk
// support — Python's autojunk only activates for sequences > 200 chars
// (usernames never get that long), and no junk callback is passed at the
// call site, so the junk-handling branches in CPython's real
// find_longest_match are unreachable here and intentionally omitted.
export class SequenceMatcher {
  private a = '';
  private b = '';
  private b2j = new Map<string, number[]>();
  private fullBCount: Map<string, number> | null = null;

  constructor(a = '', b = '') {
    this.setSeq1(a);
    this.setSeq2(b);
  }

  setSeq1(a: string): void {
    this.a = a;
  }

  setSeq2(b: string): void {
    this.b = b;
    this.b2j = new Map();
    for (let i = 0; i < b.length; i++) {
      const ch = b[i];
      let arr = this.b2j.get(ch);
      if (!arr) {
        arr = [];
        this.b2j.set(ch, arr);
      }
      arr.push(i);
    }
    this.fullBCount = null;
  }

  private findLongestMatch(
    alo: number,
    ahi: number,
    blo: number,
    bhi: number,
  ): [number, number, number] {
    const { a, b2j } = this;
    let besti = alo;
    let bestj = blo;
    let bestsize = 0;
    let j2len = new Map<number, number>();
    for (let i = alo; i < ahi; i++) {
      const newj2len = new Map<number, number>();
      const indices = b2j.get(a[i]);
      if (indices) {
        for (const j of indices) {
          if (j < blo) continue;
          if (j >= bhi) break;
          const k = (j2len.get(j - 1) ?? 0) + 1;
          newj2len.set(j, k);
          if (k > bestsize) {
            besti = i - k + 1;
            bestj = j - k + 1;
            bestsize = k;
          }
        }
      }
      j2len = newj2len;
    }
    return [besti, bestj, bestsize];
  }

  // Sum of matching block sizes only — exactly what ratio() needs.
  // Skipping the adjacent-block-merge step CPython's real
  // get_matching_blocks() does: merging only changes block boundaries,
  // never the total matched-character count, so it can't change ratio().
  private matchingCharCount(): number {
    const la = this.a.length;
    const lb = this.b.length;
    const queue: [number, number, number, number][] = [[0, la, 0, lb]];
    let total = 0;
    while (queue.length) {
      const [alo, ahi, blo, bhi] = queue.pop()!;
      const [i, j, k] = this.findLongestMatch(alo, ahi, blo, bhi);
      if (k > 0) {
        total += k;
        if (alo < i && blo < j) queue.push([alo, i, blo, j]);
        if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
      }
    }
    return total;
  }

  ratio(): number {
    const matches = this.matchingCharCount();
    return calculateRatio(matches, this.a.length + this.b.length);
  }

  // O(n) upper bound on ratio() via multiset intersection — lets the
  // caller skip the expensive ratio() call for pairs that can't possibly
  // reach the threshold.
  quickRatio(): number {
    if (this.fullBCount === null) {
      this.fullBCount = new Map();
      for (const ch of this.b) {
        this.fullBCount.set(ch, (this.fullBCount.get(ch) ?? 0) + 1);
      }
    }
    const avail = new Map<string, number>();
    let matches = 0;
    for (const ch of this.a) {
      const numb = avail.get(ch) ?? this.fullBCount.get(ch) ?? 0;
      avail.set(ch, numb - 1);
      if (numb > 0) matches += 1;
    }
    return calculateRatio(matches, this.a.length + this.b.length);
  }

  // O(1) upper bound on ratio() via lengths alone.
  realQuickRatio(): number {
    const la = this.a.length;
    const lb = this.b.length;
    return calculateRatio(Math.min(la, lb), la + lb);
  }
}

function calculateRatio(matches: number, length: number): number {
  if (length) return (2.0 * matches) / length;
  return 1.0;
}
