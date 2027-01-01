#!/bin/bash
# Run on the Mac, not in CI. Only file paths go on the command line. See RELEASING.md.
set +x
set -euo pipefail
unset GH_DEBUG DEBUG
repo=kylegrover/glslop-studio
fail() { echo "$*" >&2; exit 1; }
[[ $# == 2 && -t 0 ]] || fail 'Run in Terminal: bash .github/scripts/setup-apple.sh /path/to/certificate.p12 /path/to/AuthKey_ID.p8'
cert=$1
key=$2
[[ -f $cert && -r $cert && -f $key && -r $key ]] || fail 'Cannot read both files.'
command -v gh >/dev/null || fail 'Install GitHub CLI first.'

# The macOS system OpenSSL can read Keychain Access exports (including legacy PKCS#12).
ssl=/usr/bin/openssl
IFS= read -rs -p 'Password for the .p12 (hidden): ' password
echo
[[ -n $password ]] || fail 'Export the certificate with a password.'
p12() { printf '%s\n' "$password" | "$ssl" pkcs12 -in "$cert" -passin stdin "$@"; }
leaf=$(p12 -clcerts -nokeys) || fail 'Could not unlock the .p12.'
[[ $(grep -c 'BEGIN CERTIFICATE' <<< "$leaf") == 1 ]] || fail 'Export a single Developer ID Application identity.'
x509() { "$ssl" x509 -noout "$@" <<< "$leaf"; }
x509 -checkend 0 >/dev/null || fail 'Certificate expired.'
identity=$(x509 -subject -nameopt sep_multiline,utf8 | sed -n 's/^ *CN=//p')
[[ $identity =~ ^Developer\ ID\ Application:\ .+\ \([A-Z0-9]{10}\)$ ]] || fail 'Expected a Developer ID Application certificate.'
# Only the public halves are compared. The unencrypted signing key never leaves the pipe.
pub=$(p12 -nocerts -nodes | "$ssl" pkey -passin pass: -pubout) || fail 'Missing private key. Export from My Certificates.'
[[ $pub == "$(x509 -pubkey)" ]] || fail 'The certificate and private key do not match.'
"$ssl" pkey -in "$key" -passin pass: -pubout | "$ssl" ec -pubin -text -noout 2>/dev/null | grep -q 'ASN1 OID: prime256v1' || fail 'Expected an App Store Connect .p8 key.'

# Only Apple can confirm the IDs and permissions. The filename is a hint, not proof.
hint=''
if [[ ${key##*/} =~ ^AuthKey_([A-Z0-9]{10})\.p8$ ]]; then hint=${BASH_REMATCH[1]}; fi
read -r -p "App Store Connect API Key ID (not Team ID)${hint:+ [$hint]}: " id
id=${id:-$hint}
[[ $id =~ ^[A-Z0-9]{10}$ ]] || fail 'Expected a 10-character key ID.'
[[ $identity != *"($id)" ]] || fail 'That is the certificate Team ID. Use the API Key ID from App Store Connect.'
[[ -z $hint || $id == "$hint" ]] || fail 'Key ID does not match the AuthKey filename. Check the .p8 file.'
read -r -p 'Issuer ID (App Store Connect, not the Team ID): ' issuer
[[ $issuer =~ ^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$ ]] || fail 'Expected a UUID.'
printf 'Signing identity: %s\nAPI Key ID: %s\n' "$identity" "$id"
read -r -p "Set six Actions secrets on $repo? [y/N] " confirm
[[ $confirm == [yY] ]] || exit 0
# gh reads each secret from stdin. A failed upload can be retried by running this script again.
place() { gh secret set "$1" --repo "$repo"; }
"$ssl" base64 -A -in "$cert" | place APPLE_CERTIFICATE
printf %s "$password" | place APPLE_CERTIFICATE_PASSWORD
printf %s "$identity" | place APPLE_SIGNING_IDENTITY
printf %s "$issuer" | place APPLE_API_ISSUER
printf %s "$id" | place APPLE_API_KEY
place APPLE_API_PRIVATE_KEY < "$key"
echo 'Apple secrets set. Test the release workflow before publishing.'
