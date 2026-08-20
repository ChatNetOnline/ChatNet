/*
  CHATNET! — REAL ONLINE VERSION
  Supabase Auth + Postgres + Realtime.

  The publishable key is safe to use in browser code. NEVER put a
  service_role/secret key in this file.
*/

const SUPABASE_URL = "https://mavmwpsdstyqxhwwamor.supabase.co";
const SUPABASE_KEY = "sb_publishable_LUldtEf-XjtMKLRGbKiKFA_-av73DHw";
const OFFICIAL_ID = "00000000-0000-0000-0000-000000000001";

let supabaseClient = null;
let session = null;
let me = null;
let friends = [];
let active = OFFICIAL_ID;
let messages = [];
let messageChannel = null;
let callChannel = null;
let pc = null;
let localStream = null;
let muted = false;

const $ = (id) => document.getElementById(id);

function esc(value) {
  const d = document.createElement("div");
  d.textContent = value ?? "";
  return d.innerHTML;
}

function time(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function messageHtml(text, mine, ts) {
  return `<div class="message ${mine ? "mine" : ""}">
    <div class="bubble">${esc(text)}</div>
    <div class="time">${time(ts)}</div>
  </div>`;
}

function setAuthMessage(text, type = "error") {
  const el = $("authMessage");
  el.textContent = text || "";
  el.className = `form-message ${type}`;
}

function setConfigError(text) {
  const el = $("configError");
  el.textContent = text;
  el.classList.remove("hidden");
}

function showApp() {
  $("authScreen").classList.add("hidden");
  $("app").classList.remove("hidden");
}

function showAuth() {
  $("app").classList.add("hidden");
  $("authScreen").classList.remove("hidden");
}

async function init() {
  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    setConfigError("ChatNet could not load its online connection. Please refresh the page.");
    return;
  }

  try {
    supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  } catch (error) {
    console.error(error);
    setConfigError("ChatNet could not connect to Supabase. Check the Supabase URL and publishable key.");
    return;
  }

  bindAuthUI();
  bindAppUI();

  const { data, error } = await supabaseClient.auth.getSession();
  if (error) {
    console.error(error);
    setAuthMessage("Could not check your login session. Please refresh and try again.");
    return;
  }

  if (data.session) {
    await enterApp(data.session);
  } else {
    showAuth();
  }

  supabaseClient.auth.onAuthStateChange(async (_event, nextSession) => {
    session = nextSession;

    if (nextSession) {
      await enterApp(nextSession);
    } else {
      me = null;
      friends = [];
      active = OFFICIAL_ID;
      showAuth();
    }
  });
}

function bindAuthUI() {
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
      tab.classList.add("active");

      const signup = tab.dataset.mode === "signup";
      $("usernameLabel").classList.toggle("hidden", !signup);
      $("username").required = signup;
      $("password").autocomplete = signup ? "new-password" : "current-password";
      $("authSubmit").textContent = signup ? "Create Account" : "Log In";
      setAuthMessage("");
    });
  });

  $("authForm").addEventListener("submit", async (event) => {
    event.preventDefault();

    const email = $("email").value.trim();
    const password = $("password").value;
    const signup = !$("usernameLabel").classList.contains("hidden");

    setAuthMessage("Working...", "info");

    try {
      if (signup) {
        const username = $("username").value.trim();

        if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) {
          setAuthMessage("Username must be 3–24 letters, numbers or underscores.");
          return;
        }

        const { data: existing, error: lookupError } = await supabaseClient
          .from("profiles")
          .select("id")
          .ilike("username", username)
          .maybeSingle();

        if (lookupError && lookupError.code !== "PGRST116") {
          console.error(lookupError);
        }

        if (existing) {
          setAuthMessage("That username is already taken.");
          return;
        }

        const { data, error } = await supabaseClient.auth.signUp({
          email,
          password,
          options: { data: { username } }
        });

        if (error) {
          setAuthMessage(authError(error));
          return;
        }

        if (!data.session) {
          setAuthMessage("Account created! Check your email to confirm your account, then log in.", "success");
        } else {
          setAuthMessage("");
        }
      } else {
        const { error } = await supabaseClient.auth.signInWithPassword({
          email,
          password
        });

        if (error) {
          setAuthMessage(authError(error));
          return;
        }

        setAuthMessage("");
      }
    } catch (error) {
      console.error(error);
      setAuthMessage("Something went wrong. Open the browser console for details.");
    }
  });
}

function authError(error) {
  const message = String(error?.message || "").toLowerCase();

  if (message.includes("email not confirmed")) {
    return "Please confirm your email before logging in.";
  }
  if (message.includes("invalid login credentials")) {
    return "Incorrect email or password.";
  }
  if (message.includes("user already registered")) {
    return "An account with that email already exists. Try logging in.";
  }
  if (message.includes("password")) {
    return error.message;
  }

  return error?.message || "Authentication failed.";
}

function bindAppUI() {
  $("logoutBtn").addEventListener("click", async () => {
    const { error } = await supabaseClient.auth.signOut();
    if (error) alert(error.message);
  });

  $("addBtn").addEventListener("click", () => {
    $("addModal").classList.remove("hidden");
    $("userResult").innerHTML = "";
    $("searchUser").value = "";
    $("searchUser").focus();
  });

  $("findUser").addEventListener("click", findUser);
  $("searchUser").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      findUser();
    }
  });

  document.querySelectorAll("[data-close]").forEach((button) => {
    button.addEventListener("click", () => $(button.dataset.close).classList.add("hidden"));
  });

  $("messageForm").addEventListener("submit", sendMessage);
  $("infoBtn").addEventListener("click", () => alert("ChatNet! — real account-to-account chat."));
  $("callBtn").addEventListener("click", startCall);
  $("hangupBtn").addEventListener("click", endCall);

  $("muteBtn").addEventListener("click", () => {
    muted = !muted;

    if (localStream) {
      localStream.getAudioTracks().forEach((track) => {
        track.enabled = !muted;
      });
    }

    $("muteBtn").textContent = muted ? "🔇" : "🎙";
  });
}

async function enterApp(nextSession) {
  session = nextSession;
  showApp();

  const loaded = await loadMe();
  if (!loaded) {
    await supabaseClient.auth.signOut();
    return;
  }

  await loadFriends();
  await openChat(OFFICIAL_ID);
  await setupRealtime();
}

async function loadMe() {
  try {
    const { data: userData, error: userError } = await supabaseClient.auth.getUser();
    if (userError || !userData.user) {
      setAuthMessage("Your session expired. Please log in again.");
      return false;
    }

    const { data: profile, error } = await supabaseClient
      .from("profiles")
      .select("id, username")
      .eq("id", userData.user.id)
      .single();

    if (error || !profile) {
      console.error(error);
      alert("Your account exists, but your ChatNet profile could not be loaded. Make sure the ChatNet SQL setup was run in Supabase.");
      return false;
    }

    me = profile;
    $("meName").textContent = profile.username;
    $("meAvatar").textContent = profile.username.charAt(0).toUpperCase();
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

async function loadFriends() {
  const { data: rows, error } = await supabaseClient
    .from("friendships")
    .select("id,user_a,user_b,status")
    .or(`user_a.eq.${me.id},user_b.eq.${me.id}`)
    .eq("status", "accepted");

  if (error) {
    console.error(error);
    friends = [];
    renderFriends();
    return;
  }

  const ids = rows.map((row) => row.user_a === me.id ? row.user_b : row.user_a);
  if (!ids.length) {
    friends = [];
    renderFriends();
    return;
  }

  const { data: profiles, error: profileError } = await supabaseClient
    .from("profiles")
    .select("id,username")
    .in("id", ids);

  if (profileError) {
    console.error(profileError);
    friends = [];
  } else {
    friends = profiles || [];
  }

  renderFriends();
}

function renderFriends() {
  $("friends").innerHTML = friends.map((friend) => `
    <button class="friend ${active === friend.id ? "active" : ""}" data-id="${friend.id}" type="button">
      <div class="avatar">${esc(friend.username.charAt(0).toUpperCase())}</div>
      <div class="friend-info">
        <b>${esc(friend.username)}</b>
        <span>Friend</span>
      </div>
    </button>
  `).join("");

  document.querySelectorAll(".friend").forEach((button) => {
    button.addEventListener("click", () => openChat(button.dataset.id));
  });
}

async function openChat(id) {
  active = id;
  renderFriends();

  if (id === OFFICIAL_ID) {
    $("chatName").textContent = "ChatNet Official!";
    $("chatAvatar").textContent = "C";
    $("chatStatus").textContent = "Official Chat";
    $("messageInput").placeholder = "Message ChatNet Official!";
    await loadOfficial();
    return;
  }

  const friend = friends.find((item) => item.id === id);
  if (!friend) return;

  $("chatName").textContent = friend.username;
  $("chatAvatar").textContent = friend.username.charAt(0).toUpperCase();
  $("chatStatus").textContent = "Friend";
  $("messageInput").placeholder = `Message ${friend.username}...`;

  await loadMessages();
}

async function loadOfficial() {
  const key = `chatnet_welcome_${me.id}`;
  let list = JSON.parse(localStorage.getItem(key) || "null");

  if (!list) {
    list = [{
      body: "Welcome to ChatNet! 🎉\n\nYour account is ready. Add your friends and start chatting!",
      created_at: new Date().toISOString(),
      mine: false
    }];
    localStorage.setItem(key, JSON.stringify(list));
  }

  $("messages").innerHTML =
    '<div class="day">CHATNET OFFICIAL</div>' +
    list.map((item) => messageHtml(item.body, item.mine, item.created_at)).join("");

  $("messages").scrollTop = $("messages").scrollHeight;
}

async function conversationId(otherUser) {
  const { data, error } = await supabaseClient.rpc("get_conversation_id", {
    other_user: otherUser
  });

  if (error) {
    console.error(error);
    alert("Chat connection error. Make sure the ChatNet SQL setup is installed in Supabase.");
    return null;
  }

  return data;
}

async function loadMessages() {
  const conversation = await conversationId(active);
  if (!conversation) return;

  const { data, error } = await supabaseClient
    .from("messages")
    .select("id,sender_id,body,created_at")
    .eq("conversation_id", conversation)
    .order("created_at", { ascending: true })
    .limit(300);

  if (error) {
    console.error(error);
    alert(error.message);
    return;
  }

  messages = data || [];
  renderMessages();
}

function renderMessages() {
  $("messages").innerHTML = messages.length
    ? messages.map((item) => messageHtml(item.body, item.sender_id === me.id, item.created_at)).join("")
    : '<div class="day">START OF CHAT</div>';

  $("messages").scrollTop = $("messages").scrollHeight;
}

async function sendMessage(event) {
  event.preventDefault();

  if (!me || active === OFFICIAL_ID) return;

  const body = $("messageInput").value.trim();
  if (!body) return;

  const conversation = await conversationId(active);
  if (!conversation) return;

  const { error } = await supabaseClient.from("messages").insert({
    conversation_id: conversation,
    sender_id: me.id,
    body
  });

  if (error) {
    alert(error.message);
    return;
  }

  $("messageInput").value = "";
}

async function setupRealtime() {
  if (messageChannel) {
    await supabaseClient.removeChannel(messageChannel);
  }

  messageChannel = supabaseClient
    .channel(`chatnet-messages-${me.id}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "messages" },
      async (payload) => {
        const item = payload.new;

        if (
          active !== OFFICIAL_ID &&
          (item.sender_id === me.id || item.sender_id === active)
        ) {
          await loadMessages();
        }
      }
    )
    .subscribe((status) => {
      console.log("ChatNet realtime:", status);
    });
}

async function findUser() {
  const username = $("searchUser").value.trim();
  $("userResult").innerHTML = "";

  if (!username) return;

  const { data: user, error } = await supabaseClient
    .from("profiles")
    .select("id,username")
    .ilike("username", username)
    .maybeSingle();

  if (error) {
    console.error(error);
    $("userResult").innerHTML = '<p class="form-message">Could not search users.</p>';
    return;
  }

  if (!user) {
    $("userResult").innerHTML = '<p class="form-message">User not found.</p>';
    return;
  }

  if (user.id === me.id) {
    $("userResult").innerHTML = '<p class="form-message">That is your own username.</p>';
    return;
  }

  const alreadyFriend = friends.some((friend) => friend.id === user.id);
  if (alreadyFriend) {
    $("userResult").innerHTML = '<p class="form-message success">You are already friends.</p>';
    return;
  }

  $("userResult").innerHTML = `
    <div class="result">
      <div class="avatar">${esc(user.username.charAt(0).toUpperCase())}</div>
      <div class="result-main">
        <b>${esc(user.username)}</b>
        <span>ChatNet user</span>
      </div>
      <button class="primary" id="addFound" type="button">Add</button>
    </div>
  `;

  $("addFound").addEventListener("click", async () => {
    const [userA, userB] = [me.id, user.id].sort();

    const { error: addError } = await supabaseClient
      .from("friendships")
      .insert({ user_a: userA, user_b: userB, status: "accepted" });

    if (addError) {
      if (addError.code === "23505") {
        alert("You are already friends.");
      } else {
        alert(addError.message);
      }
      return;
    }

    await loadFriends();
    $("addModal").classList.add("hidden");
    await openChat(user.id);
  });
}

/* -------------------- Voice call -------------------- */

async function startCall() {
  if (active === OFFICIAL_ID) {
    alert("You can only call an actual friend.");
    return;
  }

  const friend = friends.find((item) => item.id === active);
  if (!friend) return;

  $("callName").textContent = friend.username;
  $("callAvatar").textContent = friend.username.charAt(0).toUpperCase();
  $("callText").textContent = "Starting call...";
  $("callModal").classList.remove("hidden");

  try {
    const conversation = await conversationId(active);
    if (!conversation) throw new Error("Could not create a call channel.");

    callChannel = supabaseClient.channel(`call-${conversation}`);
    await callChannel.subscribe();

    localStream = await navigator.mediaDevices.getUserMedia({ audio: true });

    pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
    });

    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        callChannel.send({
          type: "broadcast",
          event: "ice",
          payload: event.candidate
        });
      }
    };

    pc.ontrack = (event) => {
      let audio = document.getElementById("remoteAudio");
      if (!audio) {
        audio = document.createElement("audio");
        audio.id = "remoteAudio";
        audio.autoplay = true;
        document.body.appendChild(audio);
      }
      audio.srcObject = event.streams[0];
    };

    pc.onconnectionstatechange = () => {
      $("callText").textContent =
        pc.connectionState === "connected" ? "Connected" : "Calling...";
    };

    callChannel.on("broadcast", { event: "answer" }, async ({ payload }) => {
      if (payload.to === me.id && pc) {
        await pc.setRemoteDescription({ type: "answer", sdp: payload.sdp });
      }
    });

    callChannel.on("broadcast", { event: "offer" }, async ({ payload }) => {
      if (!pc || payload.from === me.id) return;

      await pc.setRemoteDescription({ type: "offer", sdp: payload.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      await callChannel.send({
        type: "broadcast",
        event: "answer",
        payload: { sdp: answer.sdp, to: payload.from }
      });
    });

    callChannel.on("broadcast", { event: "ice" }, async ({ payload }) => {
      if (!pc) return;
      try {
        await pc.addIceCandidate(payload);
      } catch (error) {
        console.warn("ICE candidate error:", error);
      }
    });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    await callChannel.send({
      type: "broadcast",
      event: "offer",
      payload: { sdp: offer.sdp, from: me.id }
    });

    $("callText").textContent = "Calling...";
  } catch (error) {
    console.error(error);
    await endCall();
    alert("Could not start the voice call. Make sure microphone permission is allowed.");
  }
}

async function endCall() {
  if (localStream) localStream.getTracks().forEach((track) => track.stop());
  if (pc) pc.close();
  if (callChannel) await supabaseClient.removeChannel(callChannel);

  localStream = null;
  pc = null;
  callChannel = null;
  $("callModal").classList.add("hidden");
}

/* Start everything after the page has loaded. */
window.addEventListener("DOMContentLoaded", init);
