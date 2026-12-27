// Expand registered aliases before Tailwind processes the stylesheet. Keeping
// the original media/container rule in place preserves selector and cascade order.
module.exports = (queries) => ({
  postcssPlugin: "orbit-responsive",
  Once(root) {
    root.walkAtRules(/^(media|container)$/, (rule) => {
      if (!/(^|\s)\(\s*--orbit-/.test(rule.params)) return;

      const name = /^\(\s*--(orbit-[a-z][a-z0-9-]*)\s*\)$/.exec(
        rule.params,
      )?.[1];
      if (!name) throw rule.error("Expected one Orbit responsive alias.");

      const variants = queries[rule.name];
      if (!Object.hasOwn(variants, name)) {
        throw rule.error(
          `Unknown Orbit responsive alias "--${name}" for @${rule.name}.`,
        );
      }

      rule.params = variants[name];
    });
  },
});
module.exports.postcss = true;
