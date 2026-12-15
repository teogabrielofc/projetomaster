#!/usr/bin/env bash
set -euo pipefail
# Comparative test without the x86 native bridge; ARM TCG can be slow.
project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
runtime_dir="$project_dir/.tmp"
emulator_name=projeto-master-android-arm
runtime_image="${ANDROID_RUNTIME_IMAGE:-kasmweb/brave:1.15.0-rolling}"

for required_file in \
  "$runtime_dir/sdk/emulator/emulator" \
  "$runtime_dir/sdk/system-images/android-23/google_apis/armeabi-v7a/system.img" \
  "$runtime_dir/avd/ProjectMasterArm.avd/config.ini"; do
  if [[ ! -f "$required_file" ]]; then
    printf 'Arquivo necessário ausente: %s\n' "$required_file" >&2
    exit 1
  fi
done

while IFS= read -r running_emulator; do
  if [[ -n "$running_emulator" && "$running_emulator" != "$emulator_name" ]]; then
    printf 'Desligue primeiro a outra instância do projeto: %s\n' "$running_emulator" >&2
    exit 1
  fi
done < <(docker ps --filter name=projeto-master-android --format '{{.Names}}')

if docker container inspect "$emulator_name" >/dev/null 2>&1; then
  docker start "$emulator_name"
  exit 0
fi

mkdir -p "$runtime_dir/runtime" "$runtime_dir/android-user"
docker run -d --name "$emulator_name" --init --ulimit core=0 \
  --user "$(id -u):$(id -g)" --network host \
  --cpus 1.5 --memory 1200m --memory-swap 1800m \
  -v "$project_dir:$project_dir" -w "$project_dir" \
  -e "ANDROID_HOME=$runtime_dir/sdk" \
  -e "ANDROID_SDK_ROOT=$runtime_dir/sdk" \
  -e "ANDROID_AVD_HOME=$runtime_dir/avd" \
  -e "ANDROID_USER_HOME=$runtime_dir/android-user" \
  -e "TMPDIR=$runtime_dir/runtime" \
  --entrypoint "$runtime_dir/sdk/emulator/emulator" "$runtime_image" \
  -avd ProjectMasterArm -memory 768 -lowram -cores 1 -engine qemu2 \
  -gpu swiftshader_indirect -no-window -no-audio -no-snapshot -no-boot-anim \
  -feature -Vulkan -accel off -ports 5556,5557 -verbose
