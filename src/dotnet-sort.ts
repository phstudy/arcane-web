// The game runtime's list sort: an introspective sort (quicksort with a median of three, insertion sort for parts of
// 16 or fewer, heapsort past a depth limit), as the .NET class library's ArraySortHelper sorts a list. It is not
// stable: items the comparer calls equal can change places, in a fixed way given the input order. Screens that sort a
// list the way the game sorts it (List.Sort with a comparer) use this, so equal keys come out in the game's order.

/** The capacity of a list filled by adding one item at a time from empty: 4, then doubled as it fills. */
export function addedCapacity(count: number): number {
  let c = count > 0 ? 4 : 0;
  while (c < count) c *= 2;
  return c;
}

/** the number of halvings that bring n below 1 (the runtime's FloorLog2: one more than the floor of log2) */
function floorLog2(n: number): number {
  let r = 0;
  while (n >= 1) {
    r++;
    n = Math.floor(n / 2);
  }
  return r;
}

/**
 * Sorts `items` in place as the game's List.Sort(comparison) does. `capacity` is the length of the list's backing
 * array (it sets the depth limit): by default that of a list filled one item at a time.
 */
export function listSort<T>(items: T[], compare: (a: T, b: T) => number, capacity = addedCapacity(items.length)): T[] {
  if (items.length < 2) return items;
  const k = items;
  const swap = (i: number, j: number) => {
    if (i !== j) [k[i], k[j]] = [k[j]!, k[i]!];
  };
  const swapIfGreater = (a: number, b: number) => {
    if (a !== b && compare(k[a]!, k[b]!) > 0) swap(a, b);
  };
  const insertionSort = (lo: number, hi: number) => {
    for (let i = lo; i < hi; i++) {
      let j = i;
      const t = k[i + 1]!;
      while (j >= lo && compare(t, k[j]!) < 0) {
        k[j + 1] = k[j]!;
        j--;
      }
      k[j + 1] = t;
    }
  };
  const downHeap = (i: number, n: number, lo: number) => {
    const d = k[lo + i - 1]!;
    while (i <= Math.floor(n / 2)) {
      let child = 2 * i;
      if (child < n && compare(k[lo + child - 1]!, k[lo + child]!) < 0) child++;
      if (!(compare(d, k[lo + child - 1]!) < 0)) break;
      k[lo + i - 1] = k[lo + child - 1]!;
      i = child;
    }
    k[lo + i - 1] = d;
  };
  const heapsort = (lo: number, hi: number) => {
    const n = hi - lo + 1;
    for (let i = Math.floor(n / 2); i >= 1; i--) downHeap(i, n, lo);
    for (let i = n; i > 1; i--) {
      swap(lo, lo + i - 1);
      downHeap(1, i - 1, lo);
    }
  };
  const partition = (lo: number, hi: number): number => {
    const middle = lo + ((hi - lo) >> 1);
    swapIfGreater(lo, middle);
    swapIfGreater(lo, hi);
    swapIfGreater(middle, hi);
    const pivot = k[middle]!;
    swap(middle, hi - 1);
    let left = lo;
    let right = hi - 1;
    while (left < right) {
      while (compare(k[++left]!, pivot) < 0);
      while (compare(pivot, k[--right]!) < 0);
      if (left >= right) break;
      swap(left, right);
    }
    swap(left, hi - 1);
    return left;
  };
  const introSort = (lo: number, hi: number, depth: number): void => {
    while (hi > lo) {
      const size = hi - lo + 1;
      if (size <= 16) {
        if (size === 2) swapIfGreater(lo, hi);
        else if (size === 3) {
          swapIfGreater(lo, hi - 1);
          swapIfGreater(lo, hi);
          swapIfGreater(hi - 1, hi);
        } else insertionSort(lo, hi);
        return;
      }
      if (depth === 0) return heapsort(lo, hi);
      depth--;
      const p = partition(lo, hi);
      introSort(p + 1, hi, depth);
      hi = p - 1;
    }
  };
  introSort(0, items.length - 1, 2 * floorLog2(Math.max(capacity, items.length)));
  return items;
}
