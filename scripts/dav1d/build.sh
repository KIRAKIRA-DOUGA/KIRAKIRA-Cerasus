#!/usr/bin/env bash
# Build the KIRAKIRA dav1d WebAssembly decoder artifacts.
#
# Usage:
#   scripts/dav1d/build.sh
#
# Requirements outside the repository:
#   1. emsdk checked out and activated at exactly 7.0.0 in ~/emsdk:
#      git clone https://github.com/emscripten-core/emsdk.git ~/emsdk
#      cd ~/emsdk && git checkout 7.0.0
#      ./emsdk install 7.0.0 && ./emsdk activate 7.0.0
#   2. meson and ninja available in PATH.
#
# The script clones dav1d 1.5.5 into a temporary directory, verifies its exact
# commit, builds single-threaded and pthread static libraries with meson, links
# wrapper.c with emcc, and copies the resulting artifacts to public/dav1d/1.5.5/.
# Set KK_DAV1D_KEEP_BUILD=1 to keep the temporary build directory for debugging.

set -euo pipefail

readonly DAV1D_VERSION="1.5.5"
readonly DAV1D_COMMIT="6c7bee685677fd997a431302be4fea8ea4017606"
readonly EMSDK_VERSION="7.0.0"
readonly EMSDK_ROOT="${EMSDK_ROOT:-$HOME/emsdk}"
readonly REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
readonly WRAPPER="$REPO_ROOT/scripts/dav1d/wrapper.c"
readonly OUT_DIR="$REPO_ROOT/public/dav1d/$DAV1D_VERSION"
readonly INITIAL_MEMORY=67108864
readonly STACK_SIZE=1048576

if [[ ! -f "$EMSDK_ROOT/emsdk_env.sh" ]]; then
	echo "error: emsdk not found at $EMSDK_ROOT" >&2
	exit 1
fi

# shellcheck disable=SC1091
source "$EMSDK_ROOT/emsdk_env.sh" >/dev/null

readonly INSTALLED_EMSDK_VERSION="$(tr -d '"' < "$EMSDK_ROOT/upstream/emscripten/emscripten-version.txt")"
if [[ "$INSTALLED_EMSDK_VERSION" != "$EMSDK_VERSION" ]]; then
	echo "error: emsdk $EMSDK_VERSION is required, found $INSTALLED_EMSDK_VERSION" >&2
	exit 1
fi

command -v meson >/dev/null || { echo "error: meson not found" >&2; exit 1; }
command -v ninja >/dev/null || { echo "error: ninja not found" >&2; exit 1; }

readonly BUILD_ROOT="$(mktemp -d /tmp/kk-dav1d-build.XXXXXX)"
if [[ "${KK_DAV1D_KEEP_BUILD:-0}" == "1" ]]; then
	echo "build directory: $BUILD_ROOT"
else
	trap 'rm -rf "$BUILD_ROOT"' EXIT
fi

readonly SRC_DIR="$BUILD_ROOT/dav1d"
git clone --quiet --depth 1 --branch "$DAV1D_VERSION" https://code.videolan.org/videolan/dav1d.git "$SRC_DIR"
readonly ACTUAL_COMMIT="$(git -C "$SRC_DIR" rev-parse HEAD)"
if [[ "$ACTUAL_COMMIT" != "$DAV1D_COMMIT" ]]; then
	echo "error: dav1d commit mismatch: expected $DAV1D_COMMIT, got $ACTUAL_COMMIT" >&2
	exit 1
fi

write_cross_file() {
	local path="$1"
	local pthreads="$2"
	local pthread_arg=""
	if [[ "$pthreads" == "1" ]]; then
		pthread_arg=", '-pthread'"
	fi
	cat > "$path" <<CROSS_EOF
[binaries]
c = 'emcc'
cpp = 'em++'
ar = 'emar'
strip = 'emstrip'
exe_wrapper = 'node'

[built-in options]
c_args = ['-O3', '-msimd128'$pthread_arg]
cpp_args = ['-O3', '-msimd128'$pthread_arg]
c_link_args = ['-O3', '-msimd128', '-sEXPORT_ALL=1'$pthread_arg]
cpp_link_args = ['-O3', '-msimd128', '-sEXPORT_ALL=1'$pthread_arg]

[host_machine]
system = 'emscripten'
cpu_family = 'wasm32'
cpu = 'wasm32'
endian = 'little'
CROSS_EOF
}

build_dav1d() {
	local name="$1"
	local pthreads="$2"
	local build_dir="$BUILD_ROOT/build-$name"
	local cross_file="$BUILD_ROOT/wasm32-$name.meson"
	write_cross_file "$cross_file" "$pthreads"
	meson setup "$build_dir" "$SRC_DIR" \
		--cross-file "$cross_file" \
		-Ddefault_library=static \
		-Denable_asm=false \
		-Denable_tools=false \
		-Denable_examples=false \
		-Denable_tests=false \
		-Denable_docs=false \
		-Dbitdepths=8,16 \
		-Dbuildtype=release >&2
	meson compile -C "$build_dir" >&2
	local library="$build_dir/src/libdav1d.a"
	if [[ ! -f "$library" ]]; then
		library="$(find "$build_dir" -name 'libdav1d.a' -print -quit)"
	fi
	if [[ ! -f "$library" ]]; then
		echo "error: libdav1d.a not found for $name" >&2
		exit 1
	fi
	printf '%s\n' "$library"
}

link_flavour() {
	local name="$1"
	local output_name="$2"
	local library="$3"
	local pthreads="$4"
	local exported_functions='["_kk_dav1d_open","_kk_dav1d_send","_kk_dav1d_get_picture","_kk_dav1d_release_picture","_kk_dav1d_flush","_kk_dav1d_close","_kk_dav1d_version","_kk_picture_struct_size","_malloc","_free"]'
	local runtime_methods='["HEAPU8","wasmMemory"]'
	local args=(
		-O3
		-msimd128
		--no-entry
		-sMODULARIZE=1
		-sEXPORT_ES6=1
		-sENVIRONMENT=worker
		-sFILESYSTEM=0
		-sALLOW_MEMORY_GROWTH=1
		-sINITIAL_MEMORY="$INITIAL_MEMORY"
		-sSTACK_SIZE="$STACK_SIZE"
		-sABORTING_MALLOC=0
		"-sEXPORTED_FUNCTIONS=$exported_functions"
		"-sEXPORTED_RUNTIME_METHODS=$runtime_methods"
		-I"$SRC_DIR/include"
		"$WRAPPER"
		"$library"
		-o "$BUILD_ROOT/out/$output_name.mjs"
	)
	if [[ "$pthreads" == "1" ]]; then
		args=(
			-pthread
			'-sPTHREAD_POOL_SIZE=Math.min(navigator.hardwareConcurrency||1,8)'
			"${args[@]}"
		)
	fi
	mkdir -p "$BUILD_ROOT/out"
	emcc "${args[@]}"
}

echo "building dav1d $DAV1D_VERSION ($DAV1D_COMMIT) with emsdk $EMSDK_VERSION"
start_time="$(date +%s)"

single_library="$(build_dav1d single 0)"
mt_library="$(build_dav1d mt 1)"

link_flavour single dav1d "$single_library" 0
link_flavour mt dav1d-mt "$mt_library" 1

mkdir -p "$OUT_DIR"
cp "$BUILD_ROOT/out/dav1d.mjs" "$BUILD_ROOT/out/dav1d.wasm" "$OUT_DIR/"
cp "$BUILD_ROOT/out/dav1d-mt.mjs" "$BUILD_ROOT/out/dav1d-mt.wasm" "$OUT_DIR/"
for worker_file in "$BUILD_ROOT/out/"dav1d-mt*.worker*; do
	if [[ -e "$worker_file" ]]; then
		cp "$worker_file" "$OUT_DIR/"
	fi
done
cp "$SRC_DIR/COPYING" "$OUT_DIR/LICENSE"

cat > "$OUT_DIR/BUILD-INFO.md" <<INFO_EOF
# dav1d wasm build information

- dav1d version: $DAV1D_VERSION
- dav1d commit: $DAV1D_COMMIT
- emsdk version: $EMSDK_VERSION
- emsdk commit: $(git -C "$EMSDK_ROOT" rev-parse HEAD)
- meson version: $(meson --version)
- ninja version: $(ninja --version)
- build script: scripts/dav1d/build.sh
- wrapper: scripts/dav1d/wrapper.c

## dav1d meson options

\`-Ddefault_library=static -Denable_asm=false -Denable_tools=false -Denable_examples=false -Denable_tests=false -Denable_docs=false -Dbitdepths=8,16 -Dbuildtype=release\`

Both variants compile dav1d with \`-O3 -msimd128\`. The pthread variant adds \`-pthread\`.

## emscripten link options

Common:

\`-O3 -msimd128 --no-entry -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker -sFILESYSTEM=0 -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=$INITIAL_MEMORY -sSTACK_SIZE=$STACK_SIZE -sABORTING_MALLOC=0\`

Exported functions:

\`_kk_dav1d_open _kk_dav1d_send _kk_dav1d_get_picture _kk_dav1d_release_picture _kk_dav1d_flush _kk_dav1d_close _kk_dav1d_version _kk_picture_struct_size _malloc _free\`

Exported runtime methods: \`HEAPU8\`, \`wasmMemory\`.

The pthread build additionally uses:

\`-pthread -sPTHREAD_POOL_SIZE=Math.min(navigator.hardwareConcurrency||1,8)\`
INFO_EOF

end_time="$(date +%s)"
echo "built artifacts in $OUT_DIR in $((end_time - start_time))s"
ls -lh "$OUT_DIR"
