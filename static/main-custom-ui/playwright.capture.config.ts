import base from './playwright.config';
/** Takes screenshots for the record. It is separate from the checks on purpose. */
export default { ...base, testDir: './capture' };
