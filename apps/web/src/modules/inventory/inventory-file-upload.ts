import { api } from "@/lib/api";

export function uploadInventoryFile<T>(path: string, file: File) {
  return api<T>(path, {
    method: "POST",
    body: file,
    headers: {
      "Content-Type": "application/octet-stream",
      "x-file-type": file.type,
      "x-file-name": encodeURIComponent(file.name),
    },
  });
}
