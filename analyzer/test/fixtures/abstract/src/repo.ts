export interface Repo { find(id: string): unknown; }
export abstract class Base { abstract run(): void; }
export class ConcreteRepo implements Repo { find(id: string) { return id; } }
