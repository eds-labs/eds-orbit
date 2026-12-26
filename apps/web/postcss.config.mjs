import { fileURLToPath } from "node:url";
import responsiveQueries from "./src/platform/design-tokens/responsive.generated.cjs";

const responsivePlugin = fileURLToPath(
  new URL("./orbit-responsive.postcss.cjs", import.meta.url),
);

export default {
  plugins: {
    [responsivePlugin]: responsiveQueries,
    "@tailwindcss/postcss": {},
  },
};
