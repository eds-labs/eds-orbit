// Runtime transport shared by web and generated OpenAPI consumers.
export class ApiError extends Error {
  constructor(
    public code: string,
    public status: number,
    public detail?: unknown,
  ) {
    super(code.replaceAll("_", " "));
  }
}

export type ApiTransport = (
  path: string,
  options: RequestInit,
) => Promise<Response>;

export function createApiClient(transport: ApiTransport) {
  return async function request<T>(
    path: string,
    options: RequestInit = {},
  ): Promise<T> {
    const response = await transport(path, {
      credentials: "same-origin",
      cache: "no-store",
      ...options,
      headers: { "Content-Type": "application/json", ...options.headers },
    });
    const value = await response.json();
    if (!response.ok)
      throw new ApiError(
        value.error?.code ?? "REQUEST_FAILED",
        response.status,
        value.error?.detail,
      );
    return value as T;
  };
}

export const request = createApiClient((path, options) => fetch(path, options));

export type { paths } from "./generated.ts";
