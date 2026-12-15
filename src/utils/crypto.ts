/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const encryptForUser = (text: string, salt: string): string => {
  if (!text) return "";
  const key = salt || "almoharif_default_salt";
  let result = "";
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i) ^ key.charCodeAt(i % key.length);
    result += String.fromCharCode(c);
  }
  return btoa(unescape(encodeURIComponent(result)));
};

export const decryptForUser = (encoded: string, salt: string): string => {
  if (!encoded) return "";
  try {
    const decodedB64 = decodeURIComponent(escape(atob(encoded)));
    const key = salt || "almoharif_default_salt";
    let result = "";
    for (let i = 0; i < decodedB64.length; i++) {
      const c = decodedB64.charCodeAt(i) ^ key.charCodeAt(i % key.length);
      result += String.fromCharCode(c);
    }
    return result;
  } catch {
    return encoded;
  }
};
