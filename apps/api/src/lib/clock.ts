export interface Clock {
  now(): Date;
}

export class SystemClock implements Clock {
  public now(): Date {
    return new Date();
  }
}

export class FakeClock implements Clock {
  private currentMs: number;

  public constructor(initial: Date = new Date('2026-01-01T00:00:00.000Z')) {
    this.currentMs = initial.getTime();
  }

  public now(): Date {
    return new Date(this.currentMs);
  }

  public set(date: Date): void {
    this.currentMs = date.getTime();
  }

  public advanceByMs(ms: number): void {
    this.currentMs += ms;
  }
}
