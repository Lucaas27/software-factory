import { expect, test } from "bun:test";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { appJwt } from "../src/github/app";

test("app JWT is RS256-signed with the app id as issuer", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
  const jwt = appJwt({ id: 123, pem }, Date.parse("2026-12-07T12:00:00Z"));
  const [h, p, s] = jwt.split(".");
  const payload = JSON.parse(Buffer.from(p!, "base64url").toString());
  expect(payload.iss).toBe("123");
  expect(payload.exp - payload.iat).toBe(600);
  const verify = createVerify("RSA-SHA256");
  verify.update(`${h}.${p}`);
  expect(verify.verify(publicKey, Buffer.from(s!, "base64url"))).toBe(true);
});
