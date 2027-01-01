const numeric = '(?:0|[1-9][0-9]*)';
const identifier = '(?:0|[1-9][0-9]*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)';
const build = '[0-9A-Za-z-]+';
const version = new RegExp(
  `^V${numeric}\\.${numeric}\\.${numeric}(?:-${identifier}(?:\\.${identifier})*)?(?:\\+${build}(?:\\.${build})*)?$`
);

export function imageTag(tag) {
  if (!version.test(tag)) return null;
  const result = tag.slice(1).replace('+', '_');
  return result.length <= 128 ? result : null;
}
