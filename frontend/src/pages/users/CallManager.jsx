import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { io } from "socket.io-client";
import { API_BASE, api } from "../../api";

function fingerprintCode(peerConnection) {
  const descriptions = [peerConnection.localDescription?.sdp, peerConnection.remoteDescription?.sdp];
  const fingerprints = [...new Set(descriptions.flatMap(sdp => (
    [...(sdp || "").matchAll(/^a=fingerprint:(sha-\d+)\s+([A-F0-9:]+)$/gim)].map(match => `${match[1].toLowerCase()}:${match[2].toLowerCase()}`)
  )))].sort();
  if (!fingerprints.length || !globalThis.crypto?.subtle) return Promise.resolve("Unavailable");
  return globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(fingerprints.join("|")))
    .then(digest => Array.from(new Uint8Array(digest).slice(0, 8), byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase());
}

function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

async function generateCallKeyPair() {
  return globalThis.crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey", "deriveBits"]);
}

async function deriveCallMediaKey(privateKey, remotePublicKey) {
  const importedRemoteKey = await globalThis.crypto.subtle.importKey("spki", remotePublicKey, { name: "ECDH", namedCurve: "P-256" }, true, []);
  const shared = await globalThis.crypto.subtle.deriveBits({ name: "ECDH", public: importedRemoteKey }, privateKey, 256);
  const hkdfKey = await globalThis.crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  return globalThis.crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode("gallerio-call-e2e-v1"), info: new TextEncoder().encode("media-encryption") },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
}

function frameNonce(prefix, sequence) {
  const nonce = new Uint8Array(12);
  nonce.set(prefix);
  new DataView(nonce.buffer).setBigUint64(4, BigInt(sequence), false);
  return nonce;
}

async function installEncodedFrameEncryption(peer, key) {
  const sendPrefix = globalThis.crypto.getRandomValues(new Uint8Array(4));
  let sendSequence = 0;
  for (const sender of peer.getSenders()) {
    if (typeof sender.createEncodedStreams !== "function") throw new Error("Application-layer call encryption is not supported by this browser.");
    const { readable, writable } = sender.createEncodedStreams();
    const encryptTransform = new TransformStream({
      async transform(frame, controller) {
        const nonce = frameNonce(sendPrefix, sendSequence++);
        const encrypted = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, frame.data));
        const output = new Uint8Array(12 + encrypted.byteLength);
        output.set(nonce);
        output.set(encrypted, 12);
        frame.data = output.buffer;
        controller.enqueue(frame);
      }
    });
    readable.pipeThrough(encryptTransform).pipeTo(writable).catch(() => {});
  }
  for (const receiver of peer.getReceivers()) {
    if (typeof receiver.createEncodedStreams !== "function") throw new Error("Application-layer call encryption is not supported by this browser.");
    const { readable, writable } = receiver.createEncodedStreams();
    const decryptTransform = new TransformStream({
      async transform(frame, controller) {
        const input = new Uint8Array(frame.data);
        if (input.byteLength < 28) throw new Error("Invalid encrypted call frame");
        const nonce = input.slice(0, 12);
        const decrypted = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, input.slice(12));
        frame.data = decrypted;
        controller.enqueue(frame);
      }
    });
    readable.pipeThrough(decryptTransform).pipeTo(writable).catch(() => {});
  }
  return { encrypted: true };
}

const CallManager = forwardRef(function CallManager({ user, onHistory }, ref) {
  const [call, setCall] = useState(null);
  const [incomingCall, setIncomingCall] = useState(null);
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [muted, setMuted] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [callError, setCallError] = useState("");
  const [callCode, setCallCode] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const peerRef = useRef(null);
  const socketRef = useRef(null);
  const localStreamRef = useRef(null);
  const callRef = useRef(null);
  const incomingRef = useRef(null);
  const signalCursor = useRef("");
  const remoteDescriptionSet = useRef(false);
  const pendingLocalCandidates = useRef([]);
  const pendingRemoteCandidates = useRef([]);
  const handledAnswerId = useRef("");
  const callEndedRef = useRef(false);
  const callKeyPairRef = useRef(null);
  const callMediaKeyRef = useRef(null);
  const remoteCallPublicKeyRef = useRef(null);
  const encryptionInstalledRef = useRef(false);

  useEffect(() => {
    const socketUrl = import.meta.env.VITE_SOCKET_URL || (import.meta.env.DEV ? "http://localhost:5000" : API_BASE || window.location.origin);
    const socket = io(socketUrl, { withCredentials: true, transports: ["websocket", "polling"] });
    socketRef.current = socket;
    socket.on("incoming-call", async () => {
      try {
        const result = await api("/api/calls/current");
        if (result.call?.direction === "incoming" && result.call.status === "ringing" && !callRef.current) {
          incomingRef.current = result.call;
          setIncomingCall(result.call);
        }
      } catch (reason) {
        setCallError(reason.message);
      }
    });
    socket.on("call-answered", async ({ callId } = {}) => {
      if (callRef.current?.id !== callId) return;
      try {
        const result = await api("/api/calls/current");
        if (result.call?.id === callId && result.call.answer) {
          if (peerRef.current) await setRemoteDescription(peerRef.current, result.call.answer);
          updateCall(result.call);
        }
      } catch (reason) {
        setCallError(reason.message);
      }
    });
    socket.on("peer-ice-candidate", async ({ callId, candidate } = {}) => {
      if ((callRef.current?.id || incomingRef.current?.id) !== callId || !candidate) return;
      const peer = peerRef.current;
      if (!peer || !remoteDescriptionSet.current) {
        pendingRemoteCandidates.current.push(candidate);
      } else {
        try { await peer.addIceCandidate(candidate); } catch { /* Ignore stale ICE candidates. */ }
      }
    });
    socket.on("call-ended", ({ callId } = {}) => {
      if ((callRef.current?.id || incomingRef.current?.id) !== callId) return;
      callEndedRef.current = true;
      updateCall(null);
      incomingRef.current = null;
      setIncomingCall(null);
      stopMedia();
    });
    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [setRemoteDescription, stopMedia, updateCall]);

  const refreshHistory = useCallback(async () => {
    try {
      const result = await api("/api/calls/history");
      onHistory?.(result.calls);
    } catch (reason) {
      setCallError(reason.message);
    }
  }, [onHistory]);

  const updateCall = useCallback(next => {
    const hadCall = Boolean(callRef.current);
    callRef.current = next;
    setCall(next);
    if (!next && hadCall) void refreshHistory();
  }, [refreshHistory]);

  const stopMedia = useCallback(() => {
    peerRef.current?.close();
    peerRef.current = null;
    localStreamRef.current?.getTracks().forEach(track => track.stop());
    localStreamRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    setMuted(false);
    setCameraEnabled(true);
    remoteDescriptionSet.current = false;
    pendingLocalCandidates.current = [];
    pendingRemoteCandidates.current = [];
    callKeyPairRef.current = null;
    callMediaKeyRef.current = null;
    remoteCallPublicKeyRef.current = null;
    encryptionInstalledRef.current = false;
  }, []);

  const makePeer = useCallback(async kind => {
    const { iceServers } = await api("/api/calls/ice-servers");
    const peer = new RTCPeerConnection({ iceServers });
    peerRef.current = peer;
    peer.addEventListener("track", event => {
      const [stream] = event.streams;
      if (stream) setRemoteStream(stream);
    });
    peer.addEventListener("connectionstatechange", () => {
      if (peer.connectionState === "failed" && callRef.current?.id) {
        void api(`/api/calls/${callRef.current.id}/end`, {
          method: "POST",
          body: JSON.stringify({ reason: "connection-failed" })
        }).catch(reason => console.warn("Could not end a failed call", reason));
        setCallError("The call connection failed. Check your network or configure TURN servers.");
        callEndedRef.current = true;
        updateCall(null);
        stopMedia();
      }
    });
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: kind === "video" ? { facingMode: "user" } : false
    });
    localStreamRef.current = stream;
    setLocalStream(stream);
    stream.getTracks().forEach(track => peer.addTrack(track, stream));
    if (!peer.getSenders().some(sender => typeof sender.createEncodedStreams === "function")) {
      throw new Error("Application-layer call encryption is not supported by this browser.");
    }
    peer.addEventListener("icecandidate", event => {
      if (!event.candidate) return;
      const currentCallId = callRef.current?.id || incomingRef.current?.id;
      socketRef.current?.emit("ice-candidate", { callId: currentCallId, candidate: event.candidate.toJSON() });
      if (!currentCallId) {
        pendingLocalCandidates.current.push(event.candidate.toJSON());
        return;
      }
      void api(`/api/calls/${currentCallId}/signals`, {
        method: "POST",
        body: JSON.stringify({ type: "ice", payload: event.candidate.toJSON() })
      }).catch(reason => setCallError(reason.message));
    });
    return peer;
  }, [stopMedia, updateCall]);

  const setRemoteDescription = useCallback(async (peer, description) => {
    if (!description || remoteDescriptionSet.current) return;
    await peer.setRemoteDescription(description);
    remoteDescriptionSet.current = true;
    for (const candidate of pendingRemoteCandidates.current.splice(0)) {
      try { await peer.addIceCandidate(candidate); } catch { /* Stale ICE candidates can be ignored after renegotiation. */ }
    }
    setCallCode(await fingerprintCode(peer));
  }, []);

  useEffect(() => {
    void refreshHistory();
    const timer = window.setInterval(() => void refreshHistory(), 30_000);
    return () => window.clearInterval(timer);
  }, [refreshHistory]);

  const flushLocalCandidates = useCallback(async callId => {
    const queued = pendingLocalCandidates.current.splice(0);
    for (const payload of queued) {
      await api(`/api/calls/${callId}/signals`, {
        method: "POST",
        body: JSON.stringify({ type: "ice", payload })
      });
    }
  }, []);

  const sendApplicationKey = useCallback(async callId => {
    if (!callKeyPairRef.current) callKeyPairRef.current = await generateCallKeyPair();
    const publicKey = await globalThis.crypto.subtle.exportKey("spki", callKeyPairRef.current.publicKey);
    await api(`/api/calls/${callId}/signals`, {
      method: "POST",
      body: JSON.stringify({ type: "key", payload: { publicKey: bytesToBase64(new Uint8Array(publicKey)) } })
    });
  }, []);

  const receiveApplicationKey = useCallback(async publicKeyBase64 => {
    if (!callKeyPairRef.current) callKeyPairRef.current = await generateCallKeyPair();
    remoteCallPublicKeyRef.current = base64ToBytes(publicKeyBase64);
    callMediaKeyRef.current = await deriveCallMediaKey(callKeyPairRef.current.privateKey, remoteCallPublicKeyRef.current);
    if (peerRef.current && !encryptionInstalledRef.current) {
      await installEncodedFrameEncryption(peerRef.current, callMediaKeyRef.current);
      encryptionInstalledRef.current = true;
      const rawMediaKey = await globalThis.crypto.subtle.exportKey("raw", callMediaKeyRef.current);
      const keyDigest = await globalThis.crypto.subtle.digest("SHA-256", rawMediaKey);
      setCallCode(Array.from(new Uint8Array(keyDigest).slice(0, 8), byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase());
    }
  }, []);

  const startCall = useCallback(async (contact, kind) => {
    if (callRef.current || incomingRef.current || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setCallError("");
    setCallCode("");
    callEndedRef.current = false;
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
        throw new Error("Voice and video calls are not supported by this browser.");
      }
      const peer = await makePeer(kind);
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      const result = await api("/api/calls", {
        method: "POST",
        body: JSON.stringify({ contactId: contact.userId, kind, offer: peer.localDescription })
      });
      signalCursor.current = "";
      updateCall(result.call);
      socketRef.current?.emit("call-user", {
        targetUserId: contact.userId,
        callId: result.call.id,
        offer: peer.localDescription,
        caller: { userId: user.id, displayName: user.displayName }
      });
      await flushLocalCandidates(result.call.id);
      await sendApplicationKey(result.call.id);
    } catch (reason) {
      stopMedia();
      setCallError(reason.message || "Could not start the call.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [flushLocalCandidates, makePeer, sendApplicationKey, stopMedia, updateCall]);

  useImperativeHandle(ref, () => ({ startCall }), [startCall]);

  const answerCall = useCallback(async () => {
    const pending = incomingRef.current;
    if (!pending || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setCallError("");
    setCallCode("");
    callEndedRef.current = false;
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
        throw new Error("Voice and video calls are not supported by this browser.");
      }
      const peer = await makePeer(pending.kind);
      await setRemoteDescription(peer, pending.offer);
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      const result = await api(`/api/calls/${pending.id}/accept`, {
        method: "POST",
        body: JSON.stringify({ answer: peer.localDescription })
      });
      signalCursor.current = "";
      incomingRef.current = null;
      setIncomingCall(null);
      updateCall(result.call);
      socketRef.current?.emit("answer-call", { callId: pending.id, answer: peer.localDescription });
      await flushLocalCandidates(pending.id);
      await sendApplicationKey(pending.id);
    } catch (reason) {
      setCallError(reason.message || "Could not answer the call.");
      stopMedia();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [flushLocalCandidates, makePeer, sendApplicationKey, setRemoteDescription, stopMedia, updateCall]);

  const declineCall = useCallback(async () => {
    const pending = incomingRef.current;
    if (!pending) return;
    try {
      await api(`/api/calls/${pending.id}/end`, { method: "POST", body: JSON.stringify({}) });
    } catch (reason) {
      setCallError(reason.message);
    }
    incomingRef.current = null;
    setIncomingCall(null);
    void refreshHistory();
  }, [refreshHistory]);

  const endCall = useCallback(async () => {
    const active = callRef.current;
    if (active) {
      try {
        socketRef.current?.emit("end-call", { callId: active.id, reason: active.status === "ringing" ? "cancelled" : "hangup" });
        await api(`/api/calls/${active.id}/end`, {
          method: "POST",
          body: JSON.stringify({ reason: active.status === "ringing" ? "cancelled" : "hangup" })
        });
      } catch (reason) {
        setCallError(reason.message);
      }
    }
    callEndedRef.current = true;
    updateCall(null);
    incomingRef.current = null;
    setIncomingCall(null);
    setCallCode("");
    stopMedia();
  }, [stopMedia, updateCall]);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const result = await api("/api/calls/current");
        if (!active) return;
        const current = result.call;
        if (!current) {
          if (callRef.current && !callEndedRef.current) {
            updateCall(null);
            stopMedia();
          }
          return;
        }
        if (current.direction === "incoming" && current.status === "ringing" && !callRef.current) {
          incomingRef.current = current;
          setIncomingCall(current);
          return;
        }
        if (current.direction === "incoming" && current.status !== "ringing" && !callRef.current) {
          incomingRef.current = null;
          setIncomingCall(null);
          return;
        }
        if (callRef.current?.id === current.id) {
          if (current.status === "active" && callRef.current.status === "ringing") updateCall(current);
        } else if (current.direction === "outgoing" && !callRef.current) {
          updateCall(current);
        }
      } catch (reason) {
        if (active) setCallError(reason.message);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [stopMedia, updateCall]);

  useEffect(() => {
    const activeCall = call;
    if (!activeCall) return undefined;
    let active = true;
    const refresh = async () => {
      try {
        const current = await api("/api/calls/current");
        if (!active || current.call?.id !== activeCall.id) {
          if (active && !callEndedRef.current) {
            callEndedRef.current = true;
            updateCall(null);
            stopMedia();
          }
          return;
        }
        if (current.call.status === "ended" || current.call.status === "rejected"
            || current.call.status === "cancelled" || current.call.status === "missed"
            || current.call.status === "failed") {
          callEndedRef.current = true;
          setCallError(current.call.status === "missed" ? "No answer." : "");
          updateCall(null);
          stopMedia();
          return;
        }
        if (current.call.direction === "outgoing" && current.call.answer
            && handledAnswerId.current !== activeCall.id) {
          handledAnswerId.current = activeCall.id;
          const peer = peerRef.current;
          if (peer) await setRemoteDescription(peer, current.call.answer);
          updateCall(current.call);
        } else if (current.call.status !== activeCall.status) {
          updateCall(current.call);
        }
      } catch (reason) {
        if (active) setCallError(reason.message);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [call, setRemoteDescription, stopMedia, updateCall]);

  useEffect(() => {
    if (!call?.id) return undefined;
    let active = true;
    const refreshSignals = async () => {
      try {
        const cursor = signalCursor.current ? `?afterId=${encodeURIComponent(signalCursor.current)}` : "";
        const result = await api(`/api/calls/${call.id}/signals${cursor}`);
        if (!active) return;
        for (const signal of result.signals) {
          signalCursor.current = signal.id;
          const peer = peerRef.current;
          if (signal.type === "key") {
            if (typeof signal.payload?.publicKey === "string") await receiveApplicationKey(signal.payload.publicKey);
            continue;
          }
          if (signal.type !== "ice") continue;
          if (!peer || !remoteDescriptionSet.current) {
            pendingRemoteCandidates.current.push(signal.payload);
          } else {
            try { await peer.addIceCandidate(signal.payload); } catch { /* Candidates from a closed ICE generation can be ignored. */ }
          }
        }
      } catch (reason) {
        if (active) setCallError(reason.message);
      }
    };
    void refreshSignals();
    const timer = window.setInterval(() => void refreshSignals(), 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [call, receiveApplicationKey]);

  useEffect(() => {
    if (!call) return undefined;
    const heartbeat = window.setInterval(() => {
      void api("/api/calls/current").catch(reason => setCallError(reason.message));
    }, 10_000);
    return () => window.clearInterval(heartbeat);
  }, [call]);

  useEffect(() => () => {
    const active = callRef.current;
    const pending = incomingRef.current;
    if (active?.id) {
      void api(`/api/calls/${active.id}/end`, {
        method: "POST",
        body: JSON.stringify({ reason: active.status === "ringing" ? "cancelled" : "hangup" })
      }).catch(reason => console.warn("Could not end a call during page cleanup", reason));
    } else if (pending?.id) {
      void api(`/api/calls/${pending.id}/end`, { method: "POST", body: JSON.stringify({}) })
        .catch(reason => console.warn("Could not decline a call during page cleanup", reason));
    }
    stopMedia();
  }, [stopMedia]);

  function toggleMute() {
    const track = localStreamRef.current?.getAudioTracks()[0];
    if (track) {
      track.enabled = !track.enabled;
      setMuted(!track.enabled);
    }
  }

  function toggleCamera() {
    const track = localStreamRef.current?.getVideoTracks()[0];
    if (track) {
      track.enabled = !track.enabled;
      setCameraEnabled(track.enabled);
    }
  }

  if (!call && !incomingCall && !callError) return null;
  const visibleCall = call || incomingCall;
  return <div className="call-overlay" role="dialog" aria-modal="true" aria-label="Voice and video call">
    <section className={`call-window${visibleCall?.kind === "video" ? " video-call" : ""}`}>
      <header className="call-window-header">
        <div><strong>{incomingCall ? "Incoming call" : call?.status === "ringing" ? "Calling…" : "Call"}</strong>
          <small>{visibleCall?.peer?.displayName || user.displayName} · {visibleCall?.kind === "video" ? "Video" : "Voice"}</small></div>
        {call && <button className="icon-button" type="button" aria-label="End call" onClick={() => void endCall()}><span className="material-symbols-outlined">close</span></button>}
      </header>
      {visibleCall?.kind === "video" && <div className="call-video-stage">
        <video ref={element => { if (element && remoteStream && element.srcObject !== remoteStream) element.srcObject = remoteStream; }} autoPlay playsInline muted className="call-remote-video" />
        <video ref={element => { if (element && localStream && element.srcObject !== localStream) element.srcObject = localStream; }} autoPlay playsInline muted className="call-local-video" />
      </div>}
      {visibleCall?.kind === "audio" && <div className="call-audio-avatar"><span className="material-symbols-outlined">call</span><strong>{visibleCall.peer?.displayName}</strong></div>}
      {visibleCall?.kind === "video" && <audio className="call-remote-audio" ref={element => { if (element && remoteStream && element.srcObject !== remoteStream) element.srcObject = remoteStream; }} autoPlay playsInline />}
      {visibleCall?.kind === "audio" && <audio className="call-remote-audio" ref={element => { if (element && remoteStream && element.srcObject !== remoteStream) element.srcObject = remoteStream; }} autoPlay playsInline />}
      {callCode && <div className="call-safety-code"><strong>Call security code: {callCode}</strong><small>Compare this 64-bit code with your contact. If it differs, end the call.</small></div>}
      {callError && <p className="form-error" role="alert">{callError}</p>}
      <footer className="call-controls">
        {incomingCall && <>
          <button className="primary-button call-answer-button" type="button" disabled={busy} onClick={() => void answerCall()}><span className="material-symbols-outlined">call</span>{busy ? "Connecting…" : "Answer"}</button>
          <button className="danger-button" type="button" disabled={busy} onClick={() => void declineCall()}>Decline</button>
        </>}
        {call && <>
          <button className="secondary-button" type="button" onClick={toggleMute}><span className="material-symbols-outlined">{muted ? "mic_off" : "mic"}</span>{muted ? "Unmute" : "Mute"}</button>
          {call.kind === "video" && <button className="secondary-button" type="button" onClick={toggleCamera}><span className="material-symbols-outlined">{cameraEnabled ? "videocam" : "videocam_off"}</span>{cameraEnabled ? "Camera off" : "Camera on"}</button>}
          <button className="danger-button" type="button" onClick={() => void endCall()}><span className="material-symbols-outlined">call_end</span>End call</button>
        </>}
        {!call && !incomingCall && callError && <button className="secondary-button" type="button" onClick={() => setCallError("")}>Dismiss</button>}
      </footer>
    </section>
  </div>;
});

export default CallManager;
