FROM python:3.10-slim-bookworm
COPY isletlink-agent tailscaled tailscale /usr/local/bin/
COPY NOTICES.txt /usr/share/doc/isletlink-agent/NOTICES.txt
COPY LICENSE /usr/share/doc/tailscale/LICENSE
COPY agent.py keepalive.py /opt/islet/
COPY fleet.py /opt/islet/fleet.py
RUN mkdir /state && chown 65532:65532 /state && chmod 700 /state
USER 65532:65532
ENV TS_NO_LOGS_NO_SUPPORT=true TS_LOGS_DIR=/tmp PYTHONDONTWRITEBYTECODE=1
HEALTHCHECK --interval=15s --start-period=40s --timeout=8s --retries=3 CMD ["python","/opt/islet/agent.py","health"]
ENTRYPOINT ["python","-u","/opt/islet/agent.py"]
