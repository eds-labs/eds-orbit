export interface Site {
  path: string;
  anchor: string;
  line: number;
  column: number;
}

export interface Finding extends Site {
  rule: string;
  subject: string;
  value: string;
  suggestion: string;
  severity: "violation" | "review";
}

export interface Registry {
  variables: ReadonlySet<string>;
  deprecatedVariables: ReadonlyMap<string, string>;
  utilities: ReadonlySet<string>;
  deprecatedUtilities: ReadonlyMap<string, string>;
  media: Readonly<Record<string, string>>;
  containers: Readonly<Record<string, string>>;
}
