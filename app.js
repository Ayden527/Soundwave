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
  purple: ["#a78bfa","167,139,250"], blue: ["#60a5fa","96,165,250"],
  red: ["#fb7185","251,113,133"], teal: ["#2dd4bf","45,212,191"],
  amber: ["#fbbf24","251,191,36"]
};
function saveSettings(){ localStorage.setItem("soundwave-settings", JSON.stringify(settings)); }
function applySettings(){
  const [color,rgb] = accentMap[settings.accent || "purple"];
  document.documentElement.style.setProperty("--accent",color);
  document.documentElement.style.setProperty("--accent-rgb",rgb);
  $("backdrop").style.filter = `blur(${settings.mode === "full" ? 0 : settings.mode === "soft" ? Math.min(8, Number(settings.blur ?? 12)) : Number(settings.blur ?? 12)}px)`;
  $("backdrop").style.opacity = settings.mode === "full" ? ".48" : settings.mode === "soft" ? ".38" : ".55";
  $("blurRange").value = settings.blur ?? 12; $("blurValue").textContent = `${settings.blur ?? 12}px`;
  document.querySelectorAll("[data-mode]").forEach(b=>b.classList.toggle("selected",b.dataset.mode === (settings.mode || "blur")));
  document.querySelectorAll("[data-accent]").forEach(b=>b.classList.toggle("selected",b.dataset.accent === (settings.accent || "purple")));
  if(settings.background){ $("backdrop").style.backgroundImage = `url("${settings.background}")`; $("backdrop").classList.add("has-image"); }
  else {$("backdrop").style.backgroundImage="";$("backdrop").classList.remove("has-image");}
}
function escapeHtml(s=""){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function durationLabel(n){if(!Number.isFinite(n))return "0:00";return `${Math.floor(n/60)}:${String(Math.floor(n%60)).padStart(2,"0")}`;}
function setMessage(title,desc,icon="✧"){ $("message").innerHTML=`<div class="message-icon">${icon}</div><h3>${escapeHtml(title)}</h3><p>${escapeHtml(desc)}</p>`; $("message").hidden=false; }
function persist(){localStorage.setItem("soundwave-favorites",JSON.stringify(favorites));localStorage.setItem("soundwave-playlist",JSON.stringify(playlist));localStorage.setItem("soundwave-track-cache",JSON.stringify(savedTracks));}
function renderTracks(items){
  lastResults=items; items.forEach(t=>savedTracks[t.identifier]=t); persist();
  const grid=$("trackGrid");grid.innerHTML="";
  $("resultCount").textContent=`${items.length} ${items.length===1?"recording":"recordings"}`;
  $("message").hidden=items.length>0;
  if(!items.length){setMessage("No recordings found","Try another search term or choose a different genre.");return;}
  items.forEach((t,i)=>{
    const liked=favorites.includes(t.identifier);
    const card=document.createElement("article");card.className="track-card";
    card.innerHTML=`<div class="track-art">♫</div><div class="track-info"><strong title="${escapeHtml(t.title)}">${escapeHtml(t.title)}</strong><span>${escapeHtml(t.creator || "Unknown artist")}</span></div><div class="track-actions"><button class="icon-button fav ${liked?"liked":""}" title="Favorite">${liked?"♥":"♡"}</button><button class="icon-button add" title="Add to playlist">＋</button><button class="icon-button play" title="Play">▶</button></div>`;
    card.querySelector(".fav").addEventListener("click",()=>toggleFavorite(t.identifier));
    card.querySelector(".play").addEventListener("click",()=>playTrack(t));\n    card.querySelector(".add").addEventListener("click",()=>{if(!playlist.includes(t.identifier))playlist.push(t.identifier);persist();card.querySelector(".add").textContent="✓";});
    grid.appendChild(card);
  });
}
async function searchArchive(term){
  $("searchInput").value=term;
  $("sectionTitle").textContent=`Results for “${term}”`;
  $("sectionEyebrow").textContent="FROM THE OPEN AUDIO COLLECTION";
  $("resultCount").textContent="Searching…";
  $("trackGrid").innerHTML="";setMessage("Tuning into the library…","Looking for recordings that match your search.","⌕");
  try{
    const url=`https://archive.org/advancedsearch.php?q=${encodeURIComponent(`mediatype:audio AND (${term})`)}&fl[]=identifier,title,creator,year&sort[]=downloads+desc&rows=18&page=1&output=json`;
    const response=await fetch(url);if(!response.ok)throw new Error("Search service unavailable");
    const data=await response.json();
    const docs=(data.response?.docs||[]).filter(d=>d.identifier);
    const hydrated=await Promise.all(docs.slice(0,15).map(async d=>{
      try{
        const r=await fetch(`https://archive.org/metadata/${encodeURIComponent(d.identifier)}`);
        const m=await r.json();const fs=(m.files||[]).filter(f=>!f.private && /\.(mp3|ogg|oga|wav|m4a)$/i.test(f.name||"") && Number(f.size||0)>0);
        fs.sort((a,b)=>({mp3:0,ogg:1,oga:1,m4a:2,wav:3}[((a.name.match(/\.([^.]+)$/)||[])[1]||"").toLowerCase()]??4)-({mp3:0,ogg:1,oga:1,m4a:2,wav:3}[((b.name.match(/\.([^.]+)$/)||[])[1]||"").toLowerCase()]??4));
        if(!fs.length)return null;
        return {...d,creator:Array.isArray(d.creator)?d.creator.join(", "):d.creator,audioUrl:`https://archive.org/download/${encodeURIComponent(d.identifier)}/${encodeURIComponent(fs[0].name)}`,fileName:fs[0].name};
      }catch{return null;}
    }));
    tracks=hydrated.filter(Boolean);
    if(!tracks.length){renderTracks([]);return;}
    renderTracks(tracks);
  }catch(err){$("resultCount").textContent="";setMessage("Couldn't reach the library","Check your connection and try again. Some networks may block the Internet Archive.","!");}
}
function toggleFavorite(id){
  favorites=favorites.includes(id)?favorites.filter(x=>x!==id):[...favorites,id];persist();
  if(currentView==="favorites")showFavorites();else renderTracks(lastResults);
  if(currentIndex>=0 && tracks[currentIndex]?.identifier===id)$("playerLike").classList.toggle("liked",favorites.includes(id));
}
async function playTrack(t){
  const index=tracks.findIndex(x=>x.identifier===t.identifier);if(index>=0)currentIndex=index;
  audio.src=t.audioUrl;audio.play().then(()=>{$("playButton").textContent="Ⅱ";}).catch(()=>{$("playButton").textContent="▶";setMessage("Playback didn't start","This recording may not allow direct playback, or your network may block its audio file.","!");});
  $("nowTitle").textContent=t.title;$("nowArtist").textContent=t.creator||"Unknown artist";
  $("miniArt").innerHTML="<span>♫</span>";$("playerLike").classList.toggle("liked",favorites.includes(t.identifier));
}
function showFavorites(){
  currentView="favorites";$("crumb").textContent="Favorites";$("heroTitle").innerHTML="Your personal<br><em>greatest hits.</em>";$("heroDescription").textContent="The recordings you've saved for another listen.";
  const items=favorites.map(id=>savedTracks[id]).filter(Boolean);
  renderTracks(items);
  if(!items.length)setMessage("Nothing saved just yet","Tap the heart on a recording to keep it here.");
  $("sectionTitle").textContent="Your favorites";$("sectionEyebrow").textContent="KEPT CLOSE";
}
function showPlaylist(){
  currentView="playlists";$("crumb").textContent="Playlists";$("heroTitle").innerHTML="Your own<br><em>soundtrack.</em>";$("heroDescription").textContent="Your saved listening queue, gathered in one place.";
  const items=playlist.map(id=>savedTracks[id]).filter(Boolean);
  renderTracks(items);if(!items.length)setMessage("Your playlist is waiting","Use the plus button on a recording to add it to your playlist.");
  $("sectionTitle").textContent="Your playlist";$("sectionEyebrow").textContent="YOUR COLLECTION";
}
document.querySelectorAll(".nav-item").forEach(b=>b.addEventListener("click",()=>{
  document.querySelectorAll(".nav-item").forEach(x=>x.classList.toggle("active",x===b));
  if(b.dataset.view==="favorites")showFavorites();else if(b.dataset.view==="playlists")showPlaylist();else{
    currentView="discover";$("crumb").textContent="Discover";$("heroTitle").innerHTML="Music for<br><em>the moments.</em>";$("heroDescription").textContent="Explore independent sounds, timeless recordings, and unexpected discoveries.";
    $("sectionTitle").textContent="Explore the library";$("sectionEyebrow").textContent="THE SOUND OF SOMETHING NEW";renderTracks(lastResults);
  }
}));
$("searchButton").addEventListener("click",()=>{const q=$("searchInput").value.trim();if(q)searchArchive(q);});
$("searchInput").addEventListener("keydown",e=>{if(e.key==="Enter")$("searchButton").click();});
document.querySelectorAll(".chip").forEach(b=>b.addEventListener("click",()=>{
  document.querySelectorAll(".chip").forEach(x=>x.classList.toggle("selected",x===b));currentView="discover";searchArchive(b.dataset.query);
}));
$("openSettings").addEventListener("click",()=>$("settingsModal").hidden=false);
$("topSettings").addEventListener("click",()=>$("settingsModal").hidden=false);
$("closeSettings").addEventListener("click",()=>$("settingsModal").hidden=true);
$("doneSettings").addEventListener("click",()=>$("settingsModal").hidden=true);
$("settingsModal").addEventListener("click",e=>{if(e.target===$("settingsModal"))$("settingsModal").hidden=true;});
$("backgroundUpload").addEventListener("change",e=>{
  const file=e.target.files?.[0];if(!file)return;
  if(file.size>5*1024*1024){alert("Please choose an image smaller than 5 MB.");e.target.value="";return;}
  const reader=new FileReader();reader.onload=()=>{settings.background=reader.result;saveSettings();applySettings();};reader.readAsDataURL(file);
});
$("removeBackground").addEventListener("click",()=>{delete settings.background;saveSettings();applySettings();});
document.querySelectorAll("[data-mode]").forEach(b=>b.addEventListener("click",()=>{settings.mode=b.dataset.mode;saveSettings();applySettings();}));
$("blurRange").addEventListener("input",e=>{settings.blur=Number(e.target.value);$("blurValue").textContent=`${settings.blur}px`;saveSettings();applySettings();});
document.querySelectorAll("[data-accent]").forEach(b=>b.addEventListener("click",()=>{settings.accent=b.dataset.accent;saveSettings();applySettings();}));
$("playButton").addEventListener("click",()=>{if(!audio.src)return;if(audio.paused)audio.play().then(()=>$("playButton").textContent="Ⅱ");else{audio.pause();$("playButton").textContent="▶";}});
$("playerLike").addEventListener("click",()=>{const t=tracks[currentIndex];if(t)toggleFavorite(t.identifier);});
$("prevButton").addEventListener("click",()=>{if(currentIndex>0)playTrack(tracks[currentIndex-1]);});
$("nextButton").addEventListener("click",()=>{if(currentIndex<tracks.length-1)playTrack(tracks[currentIndex+1]);});
audio.addEventListener("timeupdate",()=>{if(audio.duration){$("progress").value=audio.currentTime/audio.duration*100;$("currentTime").textContent=durationLabel(audio.currentTime);$("duration").textContent=durationLabel(audio.duration);}});
$("progress").addEventListener("input",()=>{if(audio.duration)audio.currentTime=Number($("progress").value)/100*audio.duration;});
$("volume").addEventListener("input",()=>audio.volume=Number($("volume").value));
audio.volume=.8;applySettings();
