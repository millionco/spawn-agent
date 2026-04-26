export interface ResolvedAdapter {
  readonly bin: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

export interface AgentAdapter {
  readonly id: string;
  readonly displayName: string;
  resolve(): Promise<ResolvedAdapter>;
  checkInstalled?(): Promise<boolean>;
  checkAuthenticated?(): Promise<boolean>;
}

export interface AdapterFactoryOptions {
  readonly binPath?: string;
  readonly env?: Readonly<Record<string, string>>;
}
