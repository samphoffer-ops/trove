// Brand cap for the feed grid (#225, ranking plan decision 4): at most
// `max` cards from one brand in any `window` consecutive cards, and never
// two side by side. The ranked order is kept wherever the cap allows: each
// card is the highest-ranked remaining one that fits. When nothing left
// fits (the tail of a feed that is mostly one brand), the highest-ranked
// card goes next anyway rather than being dropped.
export class BrandCapQueue<T> {
  private remaining: T[];
  private recent: string[] = [];

  constructor(items: T[], private brandOf: (item: T) => string, private window = 10, private max = 2) {
    this.remaining = [...items];
  }

  // The next card, skipping (and discarding) any that `skip` rejects.
  take(skip: (item: T) => boolean = () => false): T | undefined {
    this.remaining = this.remaining.filter(item => !skip(item));
    if (!this.remaining.length) return undefined;
    let index = this.remaining.findIndex(item => this.fits(this.brandOf(item)));
    if (index < 0) index = 0;
    const [item] = this.remaining.splice(index, 1);
    this.recent.push(this.brandOf(item));
    if (this.recent.length > this.window - 1) this.recent.shift();
    return item;
  }

  private fits(brand: string): boolean {
    if (this.recent[this.recent.length - 1] === brand) return false;
    return this.recent.filter(b => b === brand).length < this.max;
  }
}
