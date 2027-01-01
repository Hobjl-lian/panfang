export const encryptedDownload = {
  fileNonce: btoa("n".repeat(12)),
  sha256Cipher: "b".repeat(64),
  cipherSize: 80,
  keyWrap: {
    alg: "X25519-HKDF-SHA256-A256GCM",
    epk: btoa("e".repeat(32)),
    salt: btoa("s".repeat(16)),
    wrap_nonce: btoa("w".repeat(12)),
    cipher: btoa("c".repeat(48)),
  },
};
