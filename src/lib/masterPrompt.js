// The server answers 428 when an action needs the master password. The API client then asks for it here
// (MasterPasswordDialog registers the asker) and repeats the request with it.
let asker = null;

export function registerMasterPrompt(fn) { asker = fn; return () => { if (asker === fn) asker = null; }; }

/** Resolves to the entered master password, or null if the user cancelled. */
export function askMasterPassword({ code, message }) {
  return asker ? asker({ code, message }) : Promise.resolve(null);
}
