import StarterKit from "@tiptap/starter-kit";
import { linkAllowed } from "../../../../../packages/content-doc/src/index.ts";

/** StarterKit nodes and marks that can round-trip through orbit-doc. */
export function orbitRichTextStarterKit({ basicBlocks = false } = {}) {
  return StarterKit.configure({
    heading: { levels: [2, 3, 4] },
    ...(basicBlocks && {
      blockquote: false,
      codeBlock: false,
      horizontalRule: false,
    }),
    strike: false,
    underline: false,
    link: {
      openOnClick: false,
      autolink: true,
      defaultProtocol: "https",
      protocols: ["https", "mailto"],
      isAllowedUri: (url) => linkAllowed(url),
      shouldAutoLink: (url) => linkAllowed(url),
      HTMLAttributes: { rel: "noopener noreferrer", target: null },
    },
  });
}
