const $ = (id) => document.getElementById(id);
const audio = $("audio");

let tracks = [];
let currentIndex = -1;
let currentView = "discover";
let favorites = JSON.parse(localStorage.getItem("soundwave-favorites") || "[]");
let playlist = JSON.parse(localStorage.getItem("soundwave-playlist") || "[]");
let lastResults = [];
let savedTracks = JSON.parse(localStorage.getItem("soundwave-track-cache") || "{}");
let settings = JSON.parse(localStorage.getItem("soundwave-settings") || "{}");

const accentMap = {
  purple: ["#a78bfa", "167,139,250"],
  blue: ["#60a5fa", "96,165,250"],
  red: ["#fb7185", "251,113,133"],
  teal: ["#2dd4bf", "45,212,191"],
  amber: ["#fbbf24", "251,191,36"]
};

function saveSettings() {
  localStorage.setItem("soundwave-settings", JSON.stringify(settings));
}
function applySettings() {
  const [color, rgb] = accentMap[settings.accent || "purple"];
  document.documentElement.style.setProperty("--accent", color);
  document.documentElement.style.setProperty("--accent-rgb", rgb);
  const mode = settings.mode || "blur";
  const blur = Number(settings.blur ?? 12);
  $("backdrop").style.filter = `blur(${mode === "full" ? 0 : mode === "soft" ? Math.min(8, blur) : blur}px)`;
  $("backdrop").style.opacity = mode === "full" ? ".48" : mode === "soft" ? ".38" : ".55";
  $("blurRange").value = blur;
  $("blurValue").textContent = `${blur}px`;
  document.querySelectorAll("[data-mode]").forEach(b => b.classList.toggle("selected", b.dataset.mode === mode));
  document.querySelectorAll("[data-accent]").forEach(b => b.classList.toggle("selected", b.dataset.accent === (settings.accent || "purple")));
  if (settings.background) {
    $("backdrop").style.backgroundImage = `url("${settings.background}")`;
    $("backdrop").classList.add("has-image");
  } else {
    $("backdrop").style.backgroundImage = "";
    $("backdrop").classList.remove("has-image");
  }
}
function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}
function durationLabel(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}
function setMessage(title, description, icon = "✧") {
  $("message").innerHTML = `<div class="message-icon">${icon}</div><h3>${escapeHtml(title)}</h3><p>${escapeHtml(description)}</p>`;
  $("message").hidden = false;
}
function persist() {
  localStorage.setItem("soundwave-favorites", JSON.stringify(favorites));
  localStorage.setItem("soundwave-playlist", JSON.stringify(playlist));
  localStorage.setItem("soundwave-track-cache", JSON.stringify(savedTracks));
}
function renderTracks(items) {
  lastResults = items;
  items.forEach(track => { savedTracks[track.identifier] = track; });
  persist();

  const grid = $("trackGrid");
  grid.innerHTML = "";
  $("resultCount").textContent = `${items.length} ${items.length === 1 ? "recording" : "recordings"}`;
  $("message").hidden = items.length > 0;

  if (!items.length) {
    setMessage("No playable recordings found", "Try another genre or search. Some Archive items don't provide a browser-playable audio file.");
    return;
  }

  items.forEach(track => {
    const liked = favorites.includes(track.identifier);
    const inPlaylist = playlist.includes(track.identifier);
    const card = document.createElement("article");
    card.className = "track-card";
    card.innerHTML = `
      <div class="track-art">♫</div>
      <div class="track-info">
        <strong title="${escapeHtml(track.title)}">${escapeHtml(track.title)}</strong>
        <span>${escapeHtml(track.creator || "Unknown artist")}</span>
      </div>
      <div class="track-actions">
        <button class="icon-button fav ${liked ? "liked" : ""}" title="Favorite" aria-label="Favorite">${liked ? "♥" : "♡"}</button>
        <button class="icon-button add" title="Add to playlist" aria-label="Add to playlist">${inPlaylist ? "✓" : "＋"}</button>
        <button class="icon-button play" title="Play" aria-label="Play">▶</button>
      </div>`;
    card.querySelector(".fav").addEventListener("click", () => toggleFavorite(track.identifier));
    card.querySelector(".play").addEventListener("click", () => playTrack(track));
    card.querySelector(".add").addEventListener("click", event => {
      if (!playlist.includes(track.identifier)) playlist.push(track.identifier);
      persist();
      event.currentTarget.textContent = "✓";
    });
    grid.appendChild(card);
  });
}

async function searchArchive(term) {
  const query = term.trim();
  if (!query) return;

  $("searchInput").value = query;
  $("sectionTitle").textContent = `${query.charAt(0).toUpperCase() + query.slice(1)} mix`;
  $("sectionEyebrow").textContent = "FROM THE OPEN AUDIO COLLECTION";
  $("resultCount").textContent = "Searching…";
  $("trackGrid").innerHTML = "";
  setMessage("Tuning into the library…", `Finding ${query} recordings with playable audio.`, "⌕");

  try {
    const archiveQuery = `mediatype:audio AND (${query})`;
    const params = new URLSearchParams();
    params.set("q", archiveQuery);
    params.append("fl[]", "identifier");
    params.append("fl[]", "title");
    params.append("fl[]", "creator");
    params.append("fl[]", "year");
    params.append("sort[]", "downloads desc");
    params.set("rows", "18");
    params.set("page", "1");
    params.set("output", "json");

    const response = await fetch(`https://archive.org/advancedsearch.php?${params.toString()}`);
    if (!response.ok) throw new Error("Search service unavailable");
    const data = await response.json();
    const docs = (data.response?.docs || []).filter(item => item.identifier);

    const hydrated = await Promise.all(docs.slice(0, 15).map(async item => {
      try {
        const metadataResponse = await fetch(`https://archive.org/metadata/${encodeURIComponent(item.identifier)}`);
        if (!metadataResponse.ok) return null;
        const metadata = await metadataResponse.json();
        const files = (metadata.files || []).filter(file =>
          !file.private &&
          /\.(mp3|ogg|oga|wav|m4a)$/i.test(file.name || "") &&
          Number(file.size || 0) > 0
        );
        const rank = { mp3: 0, ogg: 1, oga: 1, m4a: 2, wav: 3 };
        files.sort((a, b) => {
          const extA = (a.name.match(/\.([^.]+)$/) || [])[1]?.toLowerCase() || "";
          const extB = (b.name.match(/\.([^.]+)$/) || [])[1]?.toLowerCase() || "";
          return (rank[extA] ?? 4) - (rank[extB] ?? 4);
        });
        if (!files.length) return null;
        return {
          ...item,
          creator: Array.isArray(item.creator) ? item.creator.join(", ") : item.creator,
          audioUrl: `https://archive.org/download/${encodeURIComponent(item.identifier)}/${encodeURIComponent(files[0].name)}`
        };
      } catch {
        return null;
      }
    }));

    tracks = hydrated.filter(Boolean);
    renderTracks(tracks);
  } catch (error) {
    $("resultCount").textContent = "";
    setMessage("Couldn't reach the library", "Check your connection. Your network may block the Internet Archive audio catalog.", "!");
  }
}

function toggleFavorite(identifier) {
  favorites = favorites.includes(identifier)
    ? favorites.filter(id => id !== identifier)
    : [...favorites, identifier];
  persist();

  if (currentView === "favorites") showFavorites();
  else renderTracks(lastResults);

  const current = tracks[currentIndex];
  if (current?.identifier === identifier) {
    $("playerLike").classList.toggle("liked", favorites.includes(identifier));
    $("playerLike").textContent = favorites.includes(identifier) ? "♥" : "♡";
  }
}
function playTrack(track) {
  const index = tracks.findIndex(item => item.identifier === track.identifier);
  if (index >= 0) currentIndex = index;
  audio.src = track.audioUrl;
  audio.play().then(() => {
    $("playButton").textContent = "Ⅱ";
  }).catch(() => {
    $("playButton").textContent = "▶";
    setMessage("Playback didn't start", "This recording may not allow direct playback, or your network may block its audio file.", "!");
  });
  $("nowTitle").textContent = track.title;
  $("nowArtist").textContent = track.creator || "Unknown artist";
  $("miniArt").innerHTML = "<span>♫</span>";
  $("playerLike").classList.toggle("liked", favorites.includes(track.identifier));
  $("playerLike").textContent = favorites.includes(track.identifier) ? "♥" : "♡";
}
function showFavorites() {
  currentView = "favorites";
  $("crumb").textContent = "Favorites";
  $("heroTitle").innerHTML = "Your personal<br><em>greatest hits.</em>";
  $("heroDescription").textContent = "The recordings you've saved for another listen.";
  const items = favorites.map(id => savedTracks[id]).filter(Boolean);
  tracks = items;
  renderTracks(items);
  if (!items.length) setMessage("Nothing saved just yet", "Tap the heart on a recording to keep it here.");
  $("sectionTitle").textContent = "Your favorites";
  $("sectionEyebrow").textContent = "KEPT CLOSE";
}
function showPlaylist() {
  currentView = "playlists";
  $("crumb").textContent = "Playlists";
  $("heroTitle").innerHTML = "Your own<br><em>soundtrack.</em>";
  $("heroDescription").textContent = "Your saved listening queue, gathered in one place.";
  const items = playlist.map(id => savedTracks[id]).filter(Boolean);
  tracks = items;
  renderTracks(items);
  if (!items.length) setMessage("Your playlist is waiting", "Use the plus button on a recording to add it to your playlist.");
  $("sectionTitle").textContent = "Your playlist";
  $("sectionEyebrow").textContent = "YOUR COLLECTION";
}

document.querySelectorAll(".nav-item").forEach(button => button.addEventListener("click", () => {
  document.querySelectorAll(".nav-item").forEach(item => item.classList.toggle("active", item === button));
  if (button.dataset.view === "favorites") {
    showFavorites();
  } else if (button.dataset.view === "playlists") {
    showPlaylist();
  } else {
    currentView = "discover";
    $("crumb").textContent = "Discover";
    $("heroTitle").innerHTML = "Music for<br><em>the moments.</em>";
    $("heroDescription").textContent = "Explore independent sounds, timeless recordings, and unexpected discoveries.";
    $("sectionTitle").textContent = "Explore the library";
    $("sectionEyebrow").textContent = "THE SOUND OF SOMETHING NEW";
    tracks = lastResults;
    renderTracks(lastResults);
  }
}));

$("searchButton").addEventListener("click", () => {
  currentView = "discover";
  const query = $("searchInput").value.trim();
  if (query) searchArchive(query);
});
$("searchInput").addEventListener("keydown", event => {
  if (event.key === "Enter") $("searchButton").click();
});
document.querySelectorAll(".chip").forEach(button => button.addEventListener("click", () => {
  document.querySelectorAll(".chip").forEach(item => item.classList.toggle("selected", item === button));
  document.querySelectorAll(".nav-item").forEach(item => item.classList.toggle("active", item.dataset.view === "discover"));
  currentView = "discover";
  $("crumb").textContent = "Discover";
  $("heroTitle").innerHTML = "Music for<br><em>the moments.</em>";
  $("heroDescription").textContent = "Pick a genre and let Soundwave find your next favorite.";
  searchArchive(button.dataset.query);
}));

$("openSettings").addEventListener("click", () => $("settingsModal").hidden = false);
$("topSettings").addEventListener("click", () => $("settingsModal").hidden = false);
$("closeSettings").addEventListener("click", () => $("settingsModal").hidden = true);
$("doneSettings").addEventListener("click", () => $("settingsModal").hidden = true);
$("settingsModal").addEventListener("click", event => {
  if (event.target === $("settingsModal")) $("settingsModal").hidden = true;
});
$("backgroundUpload").addEventListener("change", event => {
  const file = event.target.files?.[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    alert("Please choose an image smaller than 5 MB.");
    event.target.value = "";
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    settings.background = reader.result;
    saveSettings();
    applySettings();
  };
  reader.readAsDataURL(file);
});
$("removeBackground").addEventListener("click", () => {
  delete settings.background;
  saveSettings();
  applySettings();
});
document.querySelectorAll("[data-mode]").forEach(button => button.addEventListener("click", () => {
  settings.mode = button.dataset.mode;
  saveSettings();
  applySettings();
}));
$("blurRange").addEventListener("input", event => {
  settings.blur = Number(event.target.value);
  $("blurValue").textContent = `${settings.blur}px`;
  saveSettings();
  applySettings();
});
document.querySelectorAll("[data-accent]").forEach(button => button.addEventListener("click", () => {
  settings.accent = button.dataset.accent;
  saveSettings();
  applySettings();
}));

$("playButton").addEventListener("click", () => {
  if (!audio.src) return;
  if (audio.paused) audio.play().then(() => $("playButton").textContent = "Ⅱ");
  else {
    audio.pause();
    $("playButton").textContent = "▶";
  }
});
$("playerLike").addEventListener("click", () => {
  const track = tracks[currentIndex];
  if (track) toggleFavorite(track.identifier);
});
$("prevButton").addEventListener("click", () => {
  if (currentIndex > 0) playTrack(tracks[currentIndex - 1]);
});
$("nextButton").addEventListener("click", () => {
  if (currentIndex < tracks.length - 1) playTrack(tracks[currentIndex + 1]);
});
audio.addEventListener("ended", () => {
  if (currentIndex < tracks.length - 1) playTrack(tracks[currentIndex + 1]);
});
audio.addEventListener("timeupdate", () => {
  if (audio.duration) {
    $("progress").value = audio.currentTime / audio.duration * 100;
    $("currentTime").textContent = durationLabel(audio.currentTime);
    $("duration").textContent = durationLabel(audio.duration);
  }
});
$("progress").addEventListener("input", () => {
  if (audio.duration) audio.currentTime = Number($("progress").value) / 100 * audio.duration;
});
$("volume").addEventListener("input", () => audio.volume = Number($("volume").value));

audio.volume = .8;
applySettings();

// Open Soundwave with a real starter category instead of an empty library.
searchArchive("chill");
