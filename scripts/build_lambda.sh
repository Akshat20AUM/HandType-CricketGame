#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
BUILD_DIR="$ROOT_DIR/.build_lambda"
ZIP_PATH="$ROOT_DIR/lambda_handtype_cricket.zip"

rm -rf "$BUILD_DIR" "$ZIP_PATH"
mkdir -p "$BUILD_DIR"

echo "Installing dependencies for Python 3.12 arm64..."
pip install \
  --platform manylinux2014_aarch64 \
  --implementation cp \
  --python-version 3.12 \
  --only-binary=:all: \
  --target "$BUILD_DIR" \
  -r "$BACKEND_DIR/requirements.txt"

cp -r "$BACKEND_DIR/app" "$BUILD_DIR/app"

echo "Creating zip archive at $ZIP_PATH..."
python -c "import shutil; shutil.make_archive('$ZIP_PATH'.removesuffix('.zip'), 'zip', '$BUILD_DIR')"
echo "Done: $ZIP_PATH"
