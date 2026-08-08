#!/usr/bin/env bash
#
# Build every example lambda subproject to its dist/ folder so the CDK stack can
# pick them up via lambda.Code.fromAsset('./lib/lambda/node/<name>/dist').
#
# Each subproject is self-contained (its own package.json + tsconfig.json); we
# just install its dev dependencies and run tsc.
set -euo pipefail

script_dir="$(cd "$(dirname "$0")" && pwd)"
lambda_root="${script_dir}/lib/lambda/node"

for dir in "${lambda_root}"/*/; do
  name="$(basename "${dir}")"
  echo "Building lambda: ${name}"
  ( cd "${dir}" && npm install --quiet && npm run build )
done

echo "All lambdas built."
