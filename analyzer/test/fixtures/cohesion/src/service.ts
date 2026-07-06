export class Split {
  private a = 1;
  private b = 2;
  useA() { return this.a; }
  alsoA() { return this.a + 1; }
  useB() { return this.b; }   // disconnected from a-group -> 2 components
}
