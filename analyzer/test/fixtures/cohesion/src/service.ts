export class Split {
  private a = 1;
  private b = 2;
  useA() { return this.a; }
  alsoA() { return this.a + 1; }
  useB() { return this.b; }   // disconnected from a-group -> 2 components
}

export class Chain {
  private a = 1;
  step() { return this.helper(); }  // connected to helper ONLY via the call edge (no shared field)
  helper() { return this.a; }
  tail() { return 99; }             // isolated -> its own component
}
