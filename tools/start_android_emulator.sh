#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
runtime_dir="$project_dir/.tmp"
emulator_name=projeto-master-android
gpu_mode="${ANDROID_EMULATOR_GPU:-swiftshader_indirect}"
use_virtualgl="${ANDROID_EMULATOR_VIRTUALGL:-0}"
android_cores="${ANDROID_EMULATOR_CORES:-2}"
android_ram="${ANDROID_EMULATOR_RAM:-1024}"
lowram_options=()
if [[ "${ANDROID_EMULATOR_LOWRAM:-1}" == 1 ]]; then
  lowram_options+=(-lowram)
fi

for required_file in \
  "$runtime_dir/sdk/emulator/emulator" \
  "$runtime_dir/sdk/system-images/android-28/google_apis/x86/system.img" \
  "$runtime_dir/avd/ProjectMaster.avd/config.ini"; do
  if [[ ! -f "$required_file" ]]; then
    printf 'Arquivo necessário ausente: %s\n' "$required_file" >&2
    exit 1
  fi
done

if [[ ! -c /dev/kvm ]]; then
  printf 'KVM não está disponível neste computador.\n' >&2
  exit 1
fi

if docker container inspect "$emulator_name" >/dev/null 2>&1; then
  docker start "$emulator_name"
  exit 0
fi

runtime_image="${ANDROID_RUNTIME_IMAGE:-projeto-master-android-runtime:local}"
if [[ -z "${ANDROID_RUNTIME_IMAGE:-}" ]]; then
  docker build -t "$runtime_image" \
    -f "$project_dir/tools/android-emulator.Dockerfile" "$project_dir/tools"
fi

mkdir -p "$runtime_dir/runtime" "$runtime_dir/android-user"
gpu_options=()
if [[ "$gpu_mode" == host ]]; then
  if [[ ! -c /dev/dri/renderD128 ]]; then
    printf 'GPU indisponível; para diagnóstico use ANDROID_EMULATOR_GPU=swiftshader_indirect.\n' >&2
    exit 1
  fi
  mkdir -p "$runtime_dir/gpu-cache" "$runtime_dir/gpu-runtime"
  chmod 700 "$runtime_dir/gpu-runtime"
  gpu_options+=(--device /dev/dri/renderD128 --group-add "$(stat -c %g /dev/dri/renderD128)")
  gpu_options+=(-e EGL_PLATFORM=surfaceless)
  gpu_options+=(-e ANDROID_EMULATOR_USE_SYSTEM_LIBS=1)
  gpu_options+=(-e "XDG_CACHE_HOME=$runtime_dir/gpu-cache")
  gpu_options+=(-e "XDG_RUNTIME_DIR=$runtime_dir/gpu-runtime")
fi
emulator_entry=(--entrypoint "$runtime_dir/sdk/emulator/emulator" "$runtime_image")
if [[ "$use_virtualgl" == 1 ]]; then
  if [[ "$gpu_mode" != host || ! -c /dev/dri/card0 ]]; then
    printf 'VirtualGL requer GPU host e /dev/dri/card0.\n' >&2
    exit 1
  fi
  gpu_options+=(--device /dev/dri/card0 --group-add "$(stat -c %g /dev/dri/card0)")
  emulator_entry=(--entrypoint /bin/bash "$runtime_image" \
    "$project_dir/tools/run_android_virtualgl.sh" "$runtime_dir/sdk/emulator/emulator")
fi
docker run -d --name "$emulator_name" \
  --init --ulimit core=0 "${gpu_options[@]}" \
  --device /dev/kvm --group-add "$(stat -c %g /dev/kvm)" \
  --user "$(id -u):$(id -g)" \
  --network host --cpus 1.5 --memory 1400m --memory-swap 2200m \
  -v "$project_dir:$project_dir" -w "$project_dir" \
  -e "ANDROID_HOME=$runtime_dir/sdk" \
  -e "ANDROID_SDK_ROOT=$runtime_dir/sdk" \
  -e "ANDROID_AVD_HOME=$runtime_dir/avd" \
  -e "ANDROID_USER_HOME=$runtime_dir/android-user" \
  -e "TMPDIR=$runtime_dir/runtime" \
  "${emulator_entry[@]}" \
  -avd ProjectMaster -memory "$android_ram" "${lowram_options[@]}" -cores "$android_cores" -gpu "$gpu_mode" \
  -verbose -no-window -no-audio -no-snapshot -no-boot-anim \
  -feature -Vulkan -accel on -ports 5554,5555
