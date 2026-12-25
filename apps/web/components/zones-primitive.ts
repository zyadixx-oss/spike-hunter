import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import type { IChartApi, ISeriesApi, ISeriesPrimitive, IPrimitivePaneRenderer, IPrimitivePaneView, SeriesAttachedParameter, Time, UTCTimestamp } from 'lightweight-charts';

export interface Band {
  from: number;
  low: number;
  high: number;
  color: string;
  label: string;
}

/** Draws supply/demand rectangles from their origin candle to the right edge, below the candles. */
export class ZonesPrimitive implements ISeriesPrimitive<Time> {
  private bands: Band[] = [];
  private chart: IChartApi | null = null;
  private series: ISeriesApi<'Candlestick'> | null = null;
  private requestUpdate: (() => void) | null = null;
  private readonly view: IPrimitivePaneView;

  constructor() {
    const renderer: IPrimitivePaneRenderer = { draw: (t) => this.draw(t) };
    this.view = { zOrder: () => 'bottom', renderer: () => renderer };
  }
  attached(p: SeriesAttachedParameter<Time>): void {
    this.chart = p.chart as IChartApi;
    this.series = p.series as ISeriesApi<'Candlestick'>;
    this.requestUpdate = p.requestUpdate;
  }
  detached(): void {
    this.chart = this.series = this.requestUpdate = null;
  }
  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view];
  }
  set(bands: Band[]): void {
    this.bands = bands;
    this.requestUpdate?.();
  }
  private draw(target: CanvasRenderingTarget2D): void {
    const { chart, series } = this;
    if (!chart || !series) return;
    target.useMediaCoordinateSpace(({ context: c, mediaSize }) => {
      for (const b of this.bands) {
        const y1 = series.priceToCoordinate(b.high);
        const y2 = series.priceToCoordinate(b.low);
        if (y1 === null || y2 === null) continue;
        const x = Math.max(0, chart.timeScale().timeToCoordinate(b.from as UTCTimestamp) ?? 0);
        const h = Math.max(2, y2 - y1);
        c.fillStyle = `${b.color}1f`;
        c.fillRect(x, y1, mediaSize.width - x, h);
        c.strokeStyle = `${b.color}66`;
        c.lineWidth = 1;
        c.strokeRect(x + 0.5, y1 + 0.5, mediaSize.width - x, h - 1);
        c.fillStyle = '#a9b6d3';
        c.font = '10px sans-serif';
        c.fillText(b.label, x + 5, y1 - 4);
      }
    });
  }
}
