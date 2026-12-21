# The throwaway server `pnpm try` connects Viewer to: Debian's own OpenSSH, one account, `al`, and
# nothing of this Mac's. Keys, the password and the files are put in as a container starts, so the
# image holds none.
FROM debian:trixie
RUN apt-get update \
  && apt-get install --yes --no-install-recommends openssh-server \
  && apt-get clean \
  && useradd --create-home --shell /bin/bash al \
  && mkdir --parents /run/sshd /srv \
  && install --directory --owner al --group al --mode 700 /home/al/.ssh
COPY sshd_config /etc/ssh/sshd_config
EXPOSE 22
# a host key of this container's own, made as it starts
CMD ["/bin/sh", "-c", "ssh-keygen -q -t ed25519 -N '' -C viewer-try -f /etc/ssh/try_host && exec /usr/sbin/sshd -D -e"]
