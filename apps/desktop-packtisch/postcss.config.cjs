const orbitResponsive = require("@orbit/design-system/responsive-postcss");
const queries = require("@orbit/design-system/responsive");

module.exports = { plugins: [orbitResponsive(queries)] };
