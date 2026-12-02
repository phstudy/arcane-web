// A player's name as the game's name fields take it (the first-run name prompt and the profile's edit popup share the
// rule): the field takes at most USERNAME_MAX characters and drops control characters, white space, <, > and \ as
// they are typed; a name is valid at 4 to 14 characters.

/** the name fields' character limit */
export const USERNAME_MAX = 14;
/** the shortest valid name */
export const USERNAME_MIN = 4;

/** a name the game takes: 4 to 14 characters */
export const validUsername = (name: string): boolean => name.length >= USERNAME_MIN && name.length <= USERNAME_MAX;

/** what a name field keeps of typed text: no control characters, white space, <, > or \, at most USERNAME_MAX characters */
export const filterUsername = (text: string): string => [...text].filter((c) => !/[\p{Cc}\s<>\\]/u.test(c)).join("").slice(0, USERNAME_MAX);
