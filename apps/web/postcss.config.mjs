import { fileURLToPath } from "node:url";
import responsiveQueries from "@orbit/design-system/responsive";

const responsivePlugin = fileURLToPath(
  new URL("./orbit-responsive.postcss.cjs", import.meta.url),
);

export default {
  plugins: {
    [responsivePlugin]: responsiveQueries,
    "@tailwindcss/postcss": {},
  },
};
