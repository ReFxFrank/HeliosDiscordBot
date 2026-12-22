/**
 * A long name with places to wrap it in a narrow space: after an underscore,
 * and where a capital starts a new word.
 */
export const breakable = (name: string) =>
  name.replace(/([a-z])([A-Z])/g, '$1\u200b$2').replace(/_/g, '_\u200b');
