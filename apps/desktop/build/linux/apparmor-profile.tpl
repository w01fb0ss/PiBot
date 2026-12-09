abi <abi/4.0>,
include <tunables/global>

# Chromium's process sandbox and Pi Bot's bundled command-isolation helper need an unprivileged
# user namespace, which Ubuntu 24.04 and later deny to programs without a profile. Same model as
# Chrome's and VS Code's profiles: no extra confinement, only the userns permission, attached
# strictly to the exact packaged executables under /opt.
profile ${executable} "/opt/${sanitizedProductName}/${executable}-bin" flags=(unconfined) {
  userns,

  # Site-specific additions and overrides. See local/README for details.
  include if exists <local/${executable}>
}

# The bundled Node helper runs `--sandbox-doctor` without requiring DISPLAY/Chromium and is also
# the helper used by in-app command isolation. Attaching the same narrow userns rule to this exact
# packaged path keeps `--sandbox-doctor` consistent with in-app isolation without widening to any
# system binary.
profile ${executable}-node "/opt/${sanitizedProductName}/resources/bin/node" flags=(unconfined) {
  userns,

  # Site-specific additions and overrides. See local/README for details.
  include if exists <local/${executable}>
}
