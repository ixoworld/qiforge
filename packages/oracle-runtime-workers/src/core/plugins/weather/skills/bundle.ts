// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- Include the ambient text module declaration in consumer builds without a runtime import.
/// <reference path="./markdown.d.ts" />
import instructions from './weather-brief/SKILL.md' with { type: 'text' };
import format from './weather-brief/references/forecast-format.md' with { type: 'text' };
import type { BundledSkills } from '../../../../mcp/types';

export const weatherSkills: BundledSkills = {
  'weather-brief': {
    'SKILL.md': instructions,
    'references/forecast-format.md': format,
  },
};
