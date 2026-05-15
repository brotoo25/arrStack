export async function api<TResponse>(
  path: string,
  options: RequestInit = {}
): Promise<TResponse> {
  const response = await fetch(path, {
    headers: {
      "Content-Type": "application/json",
      ...options.headers
    },
    ...options
  });

  if (!response.ok) {
    const message = await response.text();
    let parsed: { error?: string } | undefined;

    try {
      parsed = JSON.parse(message) as { error?: string };
    } catch {
      parsed = undefined;
    }

    if (parsed?.error) {
      throw new Error(parsed.error);
    }

    throw new Error(message || `Request failed with ${response.status}`);
  }

  return (await response.json()) as TResponse;
}
