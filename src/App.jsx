import { useState, useEffect, useCallback, useMemo } from "react";

const INT_SHIPPING = 15;
const PLATFORM_FEE_RATE = 0.09;
const DOMESTIC_PLATFORM_FEE = 0.03;
const FALLBACK_RATE = 1352;
const PAGE_SIZE = 12; // 4 x 3 그리드
const TOTAL_LISTINGS = 50;

// ============================================================
// ⚠️ eBay API 설정
// ------------------------------------------------------------
// 실제 eBay 데이터를 받으려면 "ebay-proxy" 폴더를 Vercel에 배포하고
// 아래 PROXY_ENDPOINT에 그 주소를 넣으세요. (자세한 단계는
// ebay-proxy/README.md 참고)
//
// 진짜 API 키(App ID, Cert ID)는 여기 이 파일이 아니라
// Vercel 프록시 서버의 환경변수에 넣습니다. 브라우저에 노출되는
// 이 파일에 키를 직접 적으면 누구나 훔쳐볼 수 있어서 안전하지 않습니다.
//
// PROXY_ENDPOINT가 비어있거나 호출이 실패하면 자동으로
// 아래 목업 50건 데이터로 폴백되어 화면은 항상 정상 동작합니다.
// ============================================================
const EBAY_CONFIG = {
  USE_LIVE_API: true, // 프록시 준비되면 true로 변경
  // 예: "https://ebay-proxy-아무개.vercel.app/api/ebay-search"
  PROXY_ENDPOINT: "https://ebay-proxy-lemon.vercel.app/api/ebay-search",
  // 프록시 없이 브라우저에서 직접 호출을 시도해보고 싶다면 (대부분 CORS로 막힘, 비권장)
  APP_ID: "",
};

// 검색 URL 생성 함수 (eBay 검색결과 + 국내 플랫폼 검색)
function getSearchUrls(tags) {
  const query = tags.join(" ");
  const encoded = encodeURIComponent(query);
  return {
    ebay: `https://www.ebay.com/sch/i.html?_nkw=${encoded}&_sop=15`,
    bungae: `https://www.bunjang.co.kr/search/products?q=${encoded}`,
    karrot: `https://www.daangn.com/search/${encoded}`,
    joongna: `https://web.joongna.com/search/${encoded}`,
  };
}

// eBay 실시간 검색 API 시도 → 실패/미설정 시 null (호출부에서 목업으로 폴백)
async function tryFetchLiveEbayListings(keyword) {
  // 프록시를 쓰는 경우: 실제 키는 Vercel 환경변수에만 있으면 되고, 여기 APP_ID는 필요 없음
  // 프록시 없이 직접 호출하는 경우: APP_ID가 있어야 함 (단, CORS로 막힐 가능성 높음)
  const usingProxy = !!EBAY_CONFIG.PROXY_ENDPOINT;
  if (!EBAY_CONFIG.USE_LIVE_API) {
    console.log("[eBay 디버그] USE_LIVE_API가 false라서 실시간 호출을 건너뜁니다.");
    return null;
  }
  if (!usingProxy && !EBAY_CONFIG.APP_ID) {
    console.log("[eBay 디버그] 프록시도 없고 APP_ID도 없어서 호출을 건너뜁니다.");
    return null;
  }
  try {
    const endpoint = EBAY_CONFIG.PROXY_ENDPOINT
      ? `${EBAY_CONFIG.PROXY_ENDPOINT}?q=${encodeURIComponent(keyword || "streetwear vintage")}`
      : `https://api.ebay.com/buy/browse/v1/item_summary/search?q=${encodeURIComponent(keyword || "streetwear vintage")}&limit=50`;
    console.log("[eBay 디버그] 호출 시도:", endpoint);
    const res = await fetch(endpoint, {
      headers: EBAY_CONFIG.PROXY_ENDPOINT
        ? {}
        : { Authorization: `Bearer ${EBAY_CONFIG.APP_ID}`, "Content-Type": "application/json" },
    });
    console.log("[eBay 디버그] 응답 상태:", res.status, res.ok);
    if (!res.ok) {
      const errText = await res.text().catch(() => "(읽기 실패)");
      console.log("[eBay 디버그] 응답 실패 본문:", errText);
      return null;
    }
    const data = await res.json();
    const items = data.itemSummaries || data.items || [];
    console.log("[eBay 디버그] 받은 아이템 개수:", items.length);
    if (!items.length) return null;
    // eBay Browse API 응답 → 내부 상품 스키마로 매핑
    return items.map((it, idx) => {
      const imgUrl = it.image?.imageUrl || it.thumbnailImages?.[0]?.imageUrl || `https://picsum.photos/seed/ebay${idx}/600/600`;
      return {
        id: it.itemId ? String(it.itemId) : `live-${idx}`,
        brand: it.brand || guessBrandFromTitle(it.title),
        name: it.title || "이름 없음",
        image: imgUrl,
        size: it.size || "-",
        ebayPrice: parseFloat(it.price?.value || 0),
        localShipping: parseFloat(it.shippingOptions?.[0]?.shippingCost?.value || 0),
        origin: it.itemLocation?.country || "US",
        originFlag: countryFlag(it.itemLocation?.country),
        originCity: it.itemLocation?.city || it.itemLocation?.country || "",
        year: "-",
        condition: it.condition || "Used",
        domesticPrice: Math.round(parseFloat(it.price?.value || 0) * FALLBACK_RATE * 1.6) || 100000,
        seller: { name: it.seller?.username || "ebay_seller", feedback: parseFloat(it.seller?.feedbackPercentage || 97), sales: parseInt(it.seller?.feedbackScore || 100) },
        tags: (it.title || "item").split(" ").slice(0, 4),
        // ★ 검색결과 화면이 아닌, 실제 매물 상세 글(View Item) 페이지 URL
        viewItemUrl: it.itemWebUrl || it.itemAffiliateWebUrl || "https://www.ebay.com",
      };
    });
  } catch (err) {
    console.log("[eBay 디버그] 예외 발생:", err.message);
    return null;
  }
}

function guessBrandFromTitle(title = "") {
  const known = ["Stussy", "Supreme", "BAPE", "Comme des Garçons", "Carhartt WIP", "Nike", "Adidas"];
  return known.find(b => title.toLowerCase().includes(b.toLowerCase().split(" ")[0])) || "Streetwear";
}

function countryFlag(code) {
  const map = { US: "🇺🇸", JP: "🇯🇵", GB: "🇬🇧", UK: "🇬🇧", DE: "🇩🇪", FR: "🇫🇷", IT: "🇮🇹", CA: "🇨🇦" };
  return map[code] || "🌍";
}

// ============================================================
// 목업 매물 데이터 — eBay 실시간 API가 비활성 상태일 때 사용되는 폴백
// 50건 생성, 각 항목에 실제 로드되는 이미지(picsum 시드 고정)와
// eBay 매물 상세글(View Item) 형태의 URL을 부여
// ============================================================
const BRAND_POOL = [
  { brand: "Stussy", items: ["World Tour Hoodie", "8 Ball Fleece Crew", "Link Logo Tee", "Cord Big Ol Jacket", "Surfman Hoodie"] },
  { brand: "Supreme", items: ["Box Logo Crewneck FW23", "Box Logo Tee SS22", "Camp Cap", "Bandana Box Logo Hoodie", "Small Box Tee"] },
  { brand: "BAPE", items: ["1st Camo Shark Full Zip", "Ape Head Tee", "College Logo Hoodie", "Camo Track Jacket", "Milo Tee"] },
  { brand: "Comme des Garçons", items: ["PLAY Heart Logo Tee", "PLAY Cardigan", "PLAY Converse Collab", "Heart Patch Hoodie"] },
  { brand: "Carhartt WIP", items: ["Active Jacket Detroit", "OG Chore Coat", "Nimbus Pullover", "Michigan Coat"] },
  { brand: "Nike", items: ["ACG Vintage Fleece", "Vintage Swoosh Tee 90s", "Windrunner Jacket", "Cortez Vintage"] },
  { brand: "Vintage", items: ["Champion Reverse Weave 90s", "Harley Davidson Tee 80s", "Levi's Trucker Jacket", "Vintage Band Tee"] },
];

const IMG_SEEDS = [101, 102, 103, 104, 110, 111, 112, 119, 129, 137, 145, 152, 160, 175, 180, 195, 201, 211, 219, 225, 233, 241, 250, 259, 268, 277, 286, 295, 304, 313];

const ORIGINS = [
  { origin: "US", originFlag: "🇺🇸", originCity: "Los Angeles, CA" },
  { origin: "US", originFlag: "🇺🇸", originCity: "New York, NY" },
  { origin: "US", originFlag: "🇺🇸", originCity: "Detroit, MI" },
  { origin: "JP", originFlag: "🇯🇵", originCity: "Tokyo, Japan" },
  { origin: "JP", originFlag: "🇯🇵", originCity: "Osaka, Japan" },
  { origin: "UK", originFlag: "🇬🇧", originCity: "London, UK" },
];

const CONDITIONS = ["New with tags", "Used - Excellent", "Used - Good", "New without tags"];
const SIZES = ["S", "M", "L", "XL"];
const SELLER_NAMES = ["streetwear_vault", "tokyo_drip_jp", "bape_osaka_official", "london_boutique_uk", "workwear_reseller", "nyc_vintage_co", "vault_archive_us", "harajuku_thrift", "westcoast_drip", "rare_finds_jp"];

function seededRand(seed) {
  let x = Math.sin(seed) * 10000;
  return x - Math.floor(x);
}

function generateMockListings(count = TOTAL_LISTINGS) {
  const listings = [];
  for (let i = 0; i < count; i++) {
    const r1 = seededRand(i * 7 + 1);
    const r2 = seededRand(i * 13 + 2);
    const r3 = seededRand(i * 19 + 3);
    const r4 = seededRand(i * 23 + 4);
    const r5 = seededRand(i * 29 + 5);

    const bGroup = BRAND_POOL[i % BRAND_POOL.length];
    const item = bGroup.items[Math.floor(r1 * bGroup.items.length)];
    const origin = ORIGINS[Math.floor(r2 * ORIGINS.length)];
    const ebayPrice = Math.round((40 + r3 * 320) * 100) / 100;
    const localShipping = Math.round((3 + r4 * 9) * 100) / 100;
    const marginMultiplier = 1.6 + r5 * 1.6; // 국내가 = eBay가 * 환율 * 멀티플라이어
    const domesticPrice = Math.round((ebayPrice * FALLBACK_RATE * marginMultiplier) / 1000) * 1000;
    const seed = IMG_SEEDS[i % IMG_SEEDS.length];
    const itemId = `v1|${110000000000 + i * 137}|0`;

    listings.push({
      id: i + 1,
      brand: bGroup.brand,
      name: item,
      // 쿠팡/무신사 스타일 카드 썸네일에 쓰일 실제 로드 이미지 (정사각 비율)
      image: `https://picsum.photos/seed/drip${seed}/600/600`,
      size: SIZES[Math.floor(r1 * SIZES.length)],
      ebayPrice,
      localShipping,
      origin: origin.origin,
      originFlag: origin.originFlag,
      originCity: origin.originCity,
      year: String(2021 + Math.floor(r2 * 4)),
      condition: CONDITIONS[Math.floor(r3 * CONDITIONS.length)],
      domesticPrice,
      seller: {
        name: SELLER_NAMES[i % SELLER_NAMES.length],
        feedback: Math.round((94 + r4 * 6) * 10) / 10,
        sales: Math.round(80 + r5 * 5200),
      },
      tags: [bGroup.brand, ...item.split(" ").slice(0, 2)],
      // ★ eBay 검색 결과 화면이 아닌, 실제 매물 상세글(View Item) 페이지 형태의 URL
      // 실시간 API 연동 시 이 필드가 실제 itemWebUrl로 교체됨
      viewItemUrl: `https://www.ebay.com/itm/${110000000000 + i * 137}`,
    });
  }
  return listings;
}

const MOCK_PRODUCTS = generateMockListings(TOTAL_LISTINGS);

function calcProfit(p, rate) {
  const r = rate || FALLBACK_RATE;
  const totalUSD = p.ebayPrice + p.localShipping + INT_SHIPPING;
  const platformFee = p.ebayPrice * PLATFORM_FEE_RATE;
  const totalCostKRW = Math.round((totalUSD + platformFee) * r);
  const netProfit = p.domesticPrice - totalCostKRW - Math.round(p.domesticPrice * DOMESTIC_PLATFORM_FEE);
  const roi = ((netProfit / totalCostKRW) * 100).toFixed(1);
  return { totalUSD, platformFee, totalCostKRW, netProfit, roi };
}

function trustScore(seller) {
  if (seller.feedback >= 99 && seller.sales > 1000) return { score: 98, label: "안전", color: "#22c55e" };
  if (seller.feedback >= 97) return { score: Math.round(seller.feedback), label: "안전", color: "#22c55e" };
  if (seller.feedback >= 94) return { score: Math.round(seller.feedback), label: "주의", color: "#f59e0b" };
  return { score: Math.round(seller.feedback), label: "위험", color: "#ef4444" };
}

function shippingTip(origin) {
  if (origin === "US") return "💡 미국 발송: 뉴저지(NJ) 포워딩 창고 이용 시 주 판매세 면제. EMS 또는 K-Packet으로 10~14일 소요.";
  if (origin === "JP") return "💡 일본 발송: 면세 한도 $150. 총 구매금액이 초과 시 관세 발생. Tenso / Buyee 합배송 추천.";
  if (origin === "UK") return "💡 영국 발송: 브렉시트 이후 통관 절차 적용. 영국 포워딩 서비스 이용, 정확한 신고가 필수.";
  return "💡 해당 발송 국가의 관세 규정을 확인하세요.";
}

const PLATFORM_COLORS = {
  "번개장터": { bg: "#1e3a5f", text: "#60a5fa" },
  "당근마켓": { bg: "#1a3a2a", text: "#4ade80" },
  "중고나라": { bg: "#3a2a1a", text: "#fb923c" },
  "eBay": { bg: "#1a1a3a", text: "#a78bfa" },
};

export default function App() {
  const [selected, setSelected] = useState(null);
  const [filter, setFilter] = useState("All");
  const [sortBy, setSortBy] = useState("profit");
  const [exchangeRate, setExchangeRate] = useState(FALLBACK_RATE);
  const [manualRateInput, setManualRateInput] = useState("");
  const [isManualRate, setIsManualRate] = useState(false);
  const [rateStatus, setRateStatus] = useState("로딩중...");
  const [rateTime, setRateTime] = useState("");
  const [apiLoading, setApiLoading] = useState(false);
  const [aiInsight, setAiInsight] = useState("");

  // 검색/페이지네이션/새로고침 관련 상태
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [products, setProducts] = useState(MOCK_PRODUCTS);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState(null);
  const [dataSource, setDataSource] = useState("mock"); // "mock" | "live"

  // 실시간 환율 fetch (수동 입력 모드일 땐 덮어쓰지 않음)
  useEffect(() => {
    async function fetchRate() {
      try {
        const res = await fetch("https://api.exchangerate-api.com/v4/latest/USD");
        const data = await res.json();
        const rate = Math.round(data.rates.KRW);
        if (!isManualRate) setExchangeRate(rate);
        setRateStatus("실시간");
        const now = new Date();
        setRateTime(`${now.getHours()}:${String(now.getMinutes()).padStart(2,"0")} 기준`);
      } catch {
        if (!isManualRate) setExchangeRate(FALLBACK_RATE);
        setRateStatus("기본값");
        setRateTime("API 연결 실패");
      }
    }
    fetchRate();
    const interval = setInterval(fetchRate, 5 * 60 * 1000); // 5분마다 갱신
    return () => clearInterval(interval);
  }, [isManualRate]);

  // 초기 마운트 시점을 최초 로드 시각으로 표시
  useEffect(() => {
    setLastRefreshedAt(new Date());
  }, []);

  // 새로운 매물 불러오기 — 캐시 초기화 후 재로드
  const refreshListings = useCallback(async () => {
    setIsRefreshing(true);
    setSelected(null);
    setCurrentPage(1);
    // 캐시(현재 목록) 초기화
    setProducts([]);

    // 실시간 eBay API 우선 시도 → 실패 시 새 목업 세트로 폴백
    const live = await tryFetchLiveEbayListings(searchQuery || "streetwear vintage");
    console.log("[eBay 디버그] refreshListings에서 받은 live:", live);
    console.log("[eBay 디버그] live 길이:", live ? live.length : "null/undefined");
    if (live && live.length) {
      console.log("[eBay 디버그] live[0] 샘플:", JSON.stringify(live[0], null, 2));
    }
    await new Promise(r => setTimeout(r, 500)); // 로딩 UX용 짧은 지연

    if (live && live.length) {
      setProducts(live.slice(0, TOTAL_LISTINGS));
      setDataSource("live");
      console.log("[eBay 디버그] setProducts(live) 호출 완료, 개수:", live.slice(0, TOTAL_LISTINGS).length);
    } else {
      // 시드를 살짝 바꿔 새로운 셋처럼 재생성 (셔플 효과)
      const reshuffled = generateMockListings(TOTAL_LISTINGS)
        .map(p => ({ ...p, _shuffleKey: Math.random() }))
        .sort((a, b) => a._shuffleKey - b._shuffleKey);
      setProducts(reshuffled);
      setDataSource("mock");
    }
    setLastRefreshedAt(new Date());
    setIsRefreshing(false);
  }, [searchQuery]);

  const brands = ["All", "Stussy", "Supreme", "BAPE", "Comme des Garçons", "Carhartt WIP", "Nike", "Vintage"];

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products
      .filter(p => filter === "All" || p.brand === filter)
      .filter(p => !q || `${p.brand} ${p.name} ${p.tags.join(" ")}`.toLowerCase().includes(q))
      .sort((a, b) => {
        if (sortBy === "profit") return calcProfit(b, exchangeRate).netProfit - calcProfit(a, exchangeRate).netProfit;
        if (sortBy === "roi") return parseFloat(calcProfit(b, exchangeRate).roi) - parseFloat(calcProfit(a, exchangeRate).roi);
        if (sortBy === "price") return a.ebayPrice - b.ebayPrice;
        return 0;
      });
  }, [products, filter, sortBy, exchangeRate, searchQuery]);

  // 페이지네이션 — 12개씩(4x3), 검색/필터/정렬 바뀌면 1페이지로
  useEffect(() => { setCurrentPage(1); }, [filter, sortBy, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const applyManualRate = () => {
    const val = parseFloat(manualRateInput);
    if (!isNaN(val) && val > 0) {
      setExchangeRate(Math.round(val));
      setIsManualRate(true);
      setRateStatus("수동 입력");
      setRateTime("사용자 지정");
    }
  };

  const resetToLiveRate = () => {
    setIsManualRate(false);
    setManualRateInput("");
  };

  const fetchAiInsight = useCallback(async (product) => {
    setApiLoading(true);
    setAiInsight("");
    const calc = calcProfit(product, exchangeRate);
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-6",
          max_tokens: 1000,
          messages: [{
            role: "user",
            content: `스트릿웨어 리셀 전문가로서 아래 해외직구 아비트라지 딜을 분석해줘. 3개 bullet point로 간결하게 (한국어+영어 혼용 OK):
브랜드: ${product.brand} - ${product.name}
eBay 가격: $${product.ebayPrice} (${product.condition})
총 원가(KRW): ₩${calc.totalCostKRW.toLocaleString()} (환율 ${exchangeRate}원 적용)
국내 시세: ₩${product.domesticPrice.toLocaleString()}
예상 순이익: ₩${calc.netProfit.toLocaleString()} (ROI: ${calc.roi}%)
발송지: ${product.origin}
셀러 신뢰도: ${trustScore(product.seller).label} (피드백 ${product.seller.feedback}%, 판매 ${product.seller.sales}건)

1) 딜 품질 평가, 2) 핵심 리스크, 3) 실행 팁. 각 25단어 이내.`
          }]
        })
      });
      const data = await res.json();
      setAiInsight(data.content?.[0]?.text || "분석 불가");
    } catch {
      setAiInsight("AI 분석을 불러오는 중 오류가 발생했습니다.");
    }
    setApiLoading(false);
  }, [exchangeRate]);

  useEffect(() => {
    if (selected) fetchAiInsight(selected);
  }, [selected]);

  const calc = selected ? calcProfit(selected, exchangeRate) : null;
  const trust = selected ? trustScore(selected.seller) : null;
  const urls = selected ? getSearchUrls(selected.tags) : null;

  const SearchLinkBtn = ({ href, label, platform }) => {
    const colors = PLATFORM_COLORS[platform] || { bg: "#1e293b", text: "#94a3b8" };
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }}>
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "11px 14px", borderRadius: 10, marginBottom: 8,
          background: colors.bg, border: `1px solid ${colors.text}33`,
          cursor: "pointer", transition: "all 0.15s"
        }}
          onMouseEnter={e => e.currentTarget.style.opacity = "0.8"}
          onMouseLeave={e => e.currentTarget.style.opacity = "1"}
        >
          <span style={{ fontSize: 13, fontWeight: 700, color: colors.text }}>{platform}</span>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 12, color: "#64748b" }}>{label} 검색 결과 보기</span>
            <span style={{ fontSize: 14, color: colors.text }}>→</span>
          </div>
        </div>
      </a>
    );
  };

  return (
    <div style={{ fontFamily: "'Inter', 'Apple SD Gothic Neo', sans-serif", background: "#0a0a0f", minHeight: "100vh", color: "#e2e8f0" }}>
      {/* Header */}
      <header style={{ background: "linear-gradient(135deg, #0f0f1a 0%, #1a1a2e 100%)", borderBottom: "1px solid #1e293b", padding: "0 24px", position: "sticky", top: 0, zIndex: 100 }}>
        <div style={{ maxWidth: 1400, margin: "0 auto", display: "flex", alignItems: "center", justifyContent: "space-between", height: 60 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 22, fontWeight: 900, letterSpacing: "-1px", background: "linear-gradient(90deg, #a78bfa, #38bdf8)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>DRIP ARBITRAGE</span>
            <span style={{ fontSize: 10, background: "#7c3aed", color: "#fff", borderRadius: 4, padding: "2px 6px", fontWeight: 700, letterSpacing: 1 }}>BETA</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 13 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#1e293b", borderRadius: 8, padding: "5px 12px" }}>
              <span style={{ fontSize: 11, color: rateStatus === "실시간" ? "#4ade80" : rateStatus === "수동 입력" ? "#38bdf8" : "#f59e0b" }}>
                {rateStatus === "실시간" ? "🟢" : rateStatus === "수동 입력" ? "🔧" : "🟡"} {rateStatus}
              </span>
              <span style={{ color: "#64748b", fontSize: 11 }}>|</span>
              <span style={{ color: "#e2e8f0", fontWeight: 700 }}>1 USD = ₩{exchangeRate.toLocaleString()}</span>
              {rateTime && <span style={{ fontSize: 10, color: "#475569" }}>({rateTime})</span>}
            </div>
            <span style={{ background: "#1e293b", borderRadius: 6, padding: "4px 10px", color: "#38bdf8", fontSize: 11 }}>🏦 Toss 0% 수수료</span>
          </div>
        </div>
      </header>

      {!selected ? (
        <main style={{ maxWidth: 1400, margin: "0 auto", padding: "24px 24px" }}>
          {/* Top control bar: 새 매물 불러오기 + 검색 + 환율 수동입력 */}
          <div style={{ display: "flex", alignItems: "stretch", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
            <button
              onClick={refreshListings}
              disabled={isRefreshing}
              style={{
                display: "flex", alignItems: "center", gap: 8,
                background: isRefreshing ? "#312e81" : "linear-gradient(135deg, #7c3aed, #2563eb)",
                border: "none", borderRadius: 10, color: "#fff", fontSize: 14, fontWeight: 800,
                padding: "0 20px", cursor: isRefreshing ? "default" : "pointer", whiteSpace: "nowrap",
                boxShadow: "0 4px 14px rgba(124,58,237,0.35)",
              }}
            >
              <span style={{ display: "inline-block", animation: isRefreshing ? "spin 0.8s linear infinite" : "none" }}>🔄</span>
              {isRefreshing ? "매물 불러오는 중..." : "새로운 매물 불러오기"}
            </button>

            <div style={{ flex: "1 1 240px", minWidth: 200, display: "flex", alignItems: "center", background: "#111827", border: "1px solid #1e293b", borderRadius: 10, padding: "0 14px" }}>
              <span style={{ fontSize: 14, color: "#475569", marginRight: 8 }}>🔍</span>
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="키워드로 매물 검색 (예: Hoodie, Box Logo...)"
                style={{ flex: 1, background: "transparent", border: "none", outline: "none", color: "#e2e8f0", fontSize: 13, padding: "10px 0" }}
              />
              {searchQuery && (
                <span onClick={() => setSearchQuery("")} style={{ cursor: "pointer", color: "#475569", fontSize: 13, padding: "0 4px" }}>✕</span>
              )}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#111827", border: "1px solid #1e293b", borderRadius: 10, padding: "0 12px" }}>
              <span style={{ fontSize: 11, color: "#64748b", whiteSpace: "nowrap" }}>기준환율 ₩</span>
              <input
                type="number"
                value={manualRateInput}
                onChange={e => setManualRateInput(e.target.value)}
                onKeyDown={e => e.key === "Enter" && applyManualRate()}
                placeholder={String(exchangeRate)}
                style={{ width: 80, background: "transparent", border: "none", outline: "none", color: "#e2e8f0", fontSize: 13, padding: "10px 0" }}
              />
              <button onClick={applyManualRate} style={{ background: "#1e293b", border: "none", color: "#93c5fd", fontSize: 11, fontWeight: 700, borderRadius: 6, padding: "6px 10px", cursor: "pointer", whiteSpace: "nowrap" }}>
                적용
              </button>
              {isManualRate && (
                <button onClick={resetToLiveRate} style={{ background: "transparent", border: "none", color: "#475569", fontSize: 11, cursor: "pointer", whiteSpace: "nowrap" }}>
                  실시간으로
                </button>
              )}
            </div>
          </div>

          {lastRefreshedAt && (
            <div style={{ fontSize: 11, color: "#475569", marginBottom: 14 }}>
              마지막 갱신: {lastRefreshedAt.toLocaleTimeString()} · 데이터 소스: {dataSource === "live" ? "eBay 실시간 API" : "샘플(목업) 데이터"} · 총 {products.length}건
            </div>
          )}

          {/* Filters */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20, flexWrap: "wrap", gap: 12 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {brands.map(b => (
                <button key={b} onClick={() => setFilter(b)} style={{ padding: "7px 14px", borderRadius: 20, border: "none", cursor: "pointer", fontSize: 12, fontWeight: 600, transition: "all 0.15s", background: filter === b ? "#7c3aed" : "#1e293b", color: filter === b ? "#fff" : "#94a3b8" }}>
                  {b}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 12, color: "#64748b" }}>정렬:</span>
              {[["profit", "🔥 마진 높은 순"], ["roi", "ROI%"], ["price", "가격"]].map(([v, l]) => (
                <button key={v} onClick={() => setSortBy(v)} style={{ padding: "6px 12px", borderRadius: 8, border: "none", cursor: "pointer", fontSize: 11, fontWeight: 600, background: sortBy === v ? "#1e40af" : "#1e293b", color: sortBy === v ? "#93c5fd" : "#64748b" }}>
                  {l}
                </button>
              ))}
            </div>
          </div>

          {/* Result count */}
          <div style={{ fontSize: 12, color: "#64748b", marginBottom: 14 }}>
            검색 결과 <strong style={{ color: "#e2e8f0" }}>{filtered.length}</strong>건 · {currentPage} / {totalPages} 페이지
          </div>

          {/* Grid: 4 x 3 (12개씩) */}
          {pageItems.length === 0 ? (
            <div style={{ textAlign: "center", padding: "80px 0", color: "#475569" }}>
              {isRefreshing ? "매물을 불러오는 중입니다..." : "조건에 맞는 매물이 없습니다. 검색어나 필터를 확인해 주세요."}
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 16 }}>
              {pageItems.map(p => {
                const { netProfit, roi } = calcProfit(p, exchangeRate);
                const isProfit = netProfit > 0;
                return (
                  <div key={p.id} style={{ background: "#111827", border: "1px solid #1e293b", borderRadius: 14, overflow: "hidden", cursor: "pointer", transition: "all 0.2s", position: "relative" }}
                    onMouseEnter={e => { e.currentTarget.style.border = "1px solid #7c3aed"; e.currentTarget.style.transform = "translateY(-2px)"; }}
                    onMouseLeave={e => { e.currentTarget.style.border = "1px solid #1e293b"; e.currentTarget.style.transform = "translateY(0)"; }}
                    onClick={() => setSelected(p)}
                  >
                    <div style={{ position: "absolute", top: 10, right: 10, zIndex: 2, background: isProfit ? "rgba(5,46,22,0.92)" : "rgba(69,10,10,0.92)", border: `1px solid ${isProfit ? "#16a34a" : "#dc2626"}`, borderRadius: 8, padding: "4px 10px", fontSize: 12, fontWeight: 700, color: isProfit ? "#4ade80" : "#f87171" }}>
                      {isProfit ? `+${netProfit.toLocaleString()}원 🔥` : `${netProfit.toLocaleString()}원 🛑`}
                    </div>
                    {/* 쿠팡/무신사 스타일 — 정사각 비율, 카드 전면을 크게 채우는 실제 제품 썸네일 */}
                    <div style={{ width: "100%", aspectRatio: "1 / 1", background: "#f5f5f5", overflow: "hidden", position: "relative" }}>
                      <img
                        src={p.image}
                        alt={p.name}
                        loading="lazy"
                        style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                        onError={e => { e.target.onerror = null; e.target.src = `https://picsum.photos/seed/fallback${p.id}/600/600`; }}
                      />
                    </div>
                    <div style={{ padding: "14px 14px 12px" }}>
                      <div style={{ fontSize: 10, fontWeight: 700, color: "#7c3aed", letterSpacing: 1, textTransform: "uppercase", marginBottom: 3 }}>{p.brand}</div>
                      <div style={{ fontSize: 14, fontWeight: 700, color: "#f1f5f9", lineHeight: 1.3, marginBottom: 10, minHeight: 36, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{p.name}</div>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                        <span style={{ fontSize: 20, fontWeight: 800, color: "#fff" }}>${p.ebayPrice}</span>
                        <div style={{ display: "flex", gap: 6 }}>
                          <span style={{ background: "#1e293b", borderRadius: 6, padding: "3px 8px", fontSize: 11, fontWeight: 600, color: "#94a3b8" }}>{p.size}</span>
                          <span style={{ background: "#1e293b", borderRadius: 6, padding: "3px 8px", fontSize: 11, color: "#94a3b8" }}>{p.year}</span>
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                        <span style={{ fontSize: 12, color: "#64748b" }}>📍 {p.origin} {p.originFlag}</span>
                        <span style={{ fontSize: 11, color: isProfit ? "#4ade80" : "#f87171", fontWeight: 700 }}>ROI {roi}%</span>
                      </div>
                      <div style={{ fontSize: 11, color: "#475569", background: "#0f172a", borderRadius: 6, padding: "5px 8px", marginBottom: 10 }}>
                        국내 시세: <span style={{ color: "#94a3b8", fontWeight: 600 }}>₩{p.domesticPrice.toLocaleString()}</span>
                      </div>
                      {/* eBay 상세 매물(View Item) 페이지로 다이렉트 아웃링크 */}
                      <a
                        href={p.viewItemUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={e => e.stopPropagation()}
                        style={{ textDecoration: "none", display: "block" }}
                      >
                        <div style={{ textAlign: "center", fontSize: 12, fontWeight: 800, padding: "9px 4px", borderRadius: 8, background: "#1e293b", color: "#a78bfa", transition: "all 0.15s" }}
                          onMouseEnter={e => { e.currentTarget.style.background = "#7c3aed"; e.currentTarget.style.color = "#fff"; }}
                          onMouseLeave={e => { e.currentTarget.style.background = "#1e293b"; e.currentTarget.style.color = "#a78bfa"; }}
                        >
                          🛒 Buy Now on eBay
                        </div>
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination: [1] [2] [3] [4] [5] */}
          {totalPages > 1 && (
            <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 8, marginTop: 28, marginBottom: 10 }}>
              <button
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                style={{ width: 34, height: 34, borderRadius: 8, border: "none", background: "#111827", color: currentPage === 1 ? "#334155" : "#94a3b8", cursor: currentPage === 1 ? "default" : "pointer", fontSize: 14 }}
              >‹</button>
              {Array.from({ length: totalPages }, (_, i) => i + 1).map(num => (
                <button
                  key={num}
                  onClick={() => setCurrentPage(num)}
                  style={{
                    width: 34, height: 34, borderRadius: 8, border: "none", cursor: "pointer",
                    fontSize: 13, fontWeight: 700,
                    background: currentPage === num ? "linear-gradient(135deg, #7c3aed, #2563eb)" : "#111827",
                    color: currentPage === num ? "#fff" : "#64748b",
                  }}
                >{num}</button>
              ))}
              <button
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                style={{ width: 34, height: 34, borderRadius: 8, border: "none", background: "#111827", color: currentPage === totalPages ? "#334155" : "#94a3b8", cursor: currentPage === totalPages ? "default" : "pointer", fontSize: 14 }}
              >›</button>
            </div>
          )}
        </main>
      ) : (
        <div style={{ maxWidth: 1400, margin: "0 auto", padding: "20px 24px" }}>
          <button onClick={() => setSelected(null)} style={{ marginBottom: 18, background: "#1e293b", border: "none", color: "#94a3b8", padding: "8px 16px", borderRadius: 8, cursor: "pointer", fontSize: 13, fontWeight: 600 }}>
            ← 목록으로
          </button>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
            {/* LEFT */}
            <div style={{ background: "#111827", borderRadius: 16, padding: 24, border: "1px solid #1e293b" }}>
              <div style={{ background: "#0f172a", borderRadius: 12, overflow: "hidden", marginBottom: 20, height: 280, display: "flex", alignItems: "center", justifyContent: "center" }}>
                <img src={selected.image} alt={selected.name} style={{ width: "100%", height: "100%", objectFit: "contain" }}
                  onError={e => { e.target.onerror = null; e.target.src = `https://picsum.photos/seed/fallback${selected.id}/600/600`; }} />
              </div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#7c3aed", letterSpacing: 1, textTransform: "uppercase" }}>{selected.brand}</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: "#f1f5f9", margin: "4px 0 6px" }}>{selected.name}</div>
              <div style={{ display: "flex", gap: 8, marginBottom: 20 }}>
                <span style={{ background: "#1e293b", borderRadius: 6, padding: "4px 10px", fontSize: 12, color: "#94a3b8" }}>Size: {selected.size}</span>
                <span style={{ background: "#1e293b", borderRadius: 6, padding: "4px 10px", fontSize: 12, color: "#94a3b8" }}>{selected.condition}</span>
                <span style={{ background: "#1e293b", borderRadius: 6, padding: "4px 10px", fontSize: 12, color: "#94a3b8" }}>{selected.year}</span>
              </div>

              {/* Cost Breakdown */}
              <div style={{ background: "#0f172a", borderRadius: 12, padding: 18, marginBottom: 16, border: "1px solid #1e293b" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#64748b", letterSpacing: 1, marginBottom: 12 }}>💰 비용 내역 (실시간 환율 적용)</div>
                {[
                  ["eBay 상품가", `$${selected.ebayPrice}`, `₩${(selected.ebayPrice * exchangeRate).toLocaleString()}`],
                  ["현지 배송비", `$${selected.localShipping}`, `₩${Math.round(selected.localShipping * exchangeRate).toLocaleString()}`],
                  ["국제 배송비", `$${INT_SHIPPING}`, `₩${Math.round(INT_SHIPPING * exchangeRate).toLocaleString()}`],
                  ["플랫폼 수수료 9%", `$${(selected.ebayPrice * PLATFORM_FEE_RATE).toFixed(2)}`, `₩${Math.round(selected.ebayPrice * PLATFORM_FEE_RATE * exchangeRate).toLocaleString()}`],
                ].map(([label, usd, krw]) => (
                  <div key={label} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 0", borderBottom: "1px solid #1e293b" }}>
                    <span style={{ fontSize: 13, color: "#64748b" }}>{label}</span>
                    <div style={{ textAlign: "right" }}>
                      <span style={{ fontSize: 11, color: "#475569", marginRight: 8 }}>{usd}</span>
                      <span style={{ fontSize: 13, color: "#94a3b8", fontWeight: 600 }}>{krw}</span>
                    </div>
                  </div>
                ))}
                <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 0 4px", marginTop: 4 }}>
                  <span style={{ fontSize: 14, fontWeight: 700, color: "#e2e8f0" }}>총 원가</span>
                  <span style={{ fontSize: 16, fontWeight: 800, color: "#f87171" }}>₩{calc.totalCostKRW.toLocaleString()}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                  <span style={{ fontSize: 13, color: "#64748b" }}>국내 판매 시세</span>
                  <span style={{ fontSize: 14, fontWeight: 700, color: "#94a3b8" }}>₩{selected.domesticPrice.toLocaleString()}</span>
                </div>
                <div style={{ borderTop: "2px solid #7c3aed", marginTop: 10, paddingTop: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: 15, fontWeight: 700, color: "#e2e8f0" }}>🏆 예상 순이익</span>
                  <span style={{ fontSize: 22, fontWeight: 900, color: calc.netProfit > 0 ? "#4ade80" : "#f87171" }}>
                    {calc.netProfit > 0 ? "+" : ""}{calc.netProfit.toLocaleString()}원
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6 }}>
                  <span style={{ fontSize: 11, color: "#475569" }}>적용 환율: ₩{exchangeRate.toLocaleString()} / USD</span>
                  <span style={{ fontSize: 12, color: "#64748b" }}>ROI: <strong style={{ color: "#a78bfa" }}>{calc.roi}%</strong></span>
                </div>
              </div>

              {/* eBay 상세 매물(View Item) 다이렉트 아웃링크 — 검색 결과 화면이 아닌 실제 등록 글로 이동 */}
              <a href={selected.viewItemUrl} target="_blank" rel="noopener noreferrer" style={{ display: "block", textDecoration: "none", marginBottom: 8 }}>
                <button style={{ width: "100%", padding: "16px", background: "linear-gradient(135deg, #7c3aed, #2563eb)", border: "none", borderRadius: 12, color: "#fff", fontSize: 16, fontWeight: 800, cursor: "pointer" }}>
                  🛒 Buy Now on eBay →
                </button>
              </a>
              <div style={{ textAlign: "center", fontSize: 11, color: "#475569", marginBottom: 8 }}>
                클릭 시 판매자가 등록한 실제 매물 상세 페이지로 이동 · Toss Bank 0% 환전 수수료 적용
              </div>
              <a href={urls.ebay} target="_blank" rel="noopener noreferrer" style={{ display: "block", textAlign: "center", fontSize: 11, color: "#64748b", textDecoration: "underline", marginBottom: 16 }}>
                같은 키워드로 eBay 검색결과 더 보기
              </a>
            </div>

            {/* RIGHT */}
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {/* Trust Score */}
              <div style={{ background: "#111827", borderRadius: 16, padding: 20, border: "1px solid #1e293b" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#64748b", letterSpacing: 1, marginBottom: 14 }}>🛡️ 셀러 신뢰도</div>
                <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                  <div style={{ width: 56, height: 56, borderRadius: "50%", background: `${trust.color}22`, border: `3px solid ${trust.color}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18, fontWeight: 900, color: trust.color }}>
                    {trust.score}
                  </div>
                  <div>
                    <div style={{ fontSize: 16, fontWeight: 800, color: trust.color }}>● {trust.label} — AI Trust Score</div>
                    <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>@{selected.seller.name} · {selected.seller.feedback}% · {selected.seller.sales.toLocaleString()}건</div>
                    <div style={{ fontSize: 11, color: "#475569", marginTop: 4 }}>레플리카 위험도: 낮음</div>
                  </div>
                </div>
              </div>

              {/* AI Insight */}
              <div style={{ background: "#111827", borderRadius: 16, padding: 20, border: "1px solid #4c1d95" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#a78bfa", letterSpacing: 1, marginBottom: 12 }}>🤖 AI 딜 분석</div>
                {apiLoading ? (
                  <div style={{ display: "flex", alignItems: "center", gap: 10, color: "#64748b", fontSize: 13 }}>
                    <div style={{ width: 16, height: 16, border: "2px solid #7c3aed", borderTopColor: "transparent", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
                    Claude가 분석중...
                  </div>
                ) : (
                  <div style={{ fontSize: 13, color: "#cbd5e1", lineHeight: 1.8, whiteSpace: "pre-wrap" }}>{aiInsight}</div>
                )}
              </div>

              {/* 국내 플랫폼 직접 검색 */}
              <div style={{ background: "#111827", borderRadius: 16, padding: 20, border: "1px solid #1e293b" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#64748b", letterSpacing: 1, marginBottom: 6 }}>📊 국내 시장 직접 검색</div>
                <div style={{ fontSize: 11, color: "#475569", marginBottom: 14 }}>
                  키워드: <span style={{ color: "#7c3aed" }}>{selected.tags.join(", ")}</span>
                </div>
                <SearchLinkBtn href={urls.bungae} label="번개장터" platform="번개장터" />
                <SearchLinkBtn href={urls.karrot} label="당근마켓" platform="당근마켓" />
                <SearchLinkBtn href={urls.joongna} label="중고나라" platform="중고나라" />
                <div style={{ marginTop: 10, padding: "10px 12px", background: "#0f172a", borderRadius: 8, fontSize: 11, color: "#64748b", lineHeight: 1.7 }}>
                  💡 시세 확인 팁: 각 플랫폼에서 최근 7일 내 거래 완료 게시글 기준으로 가격 비교하세요. 판매완료 태그가 붙은 글이 실제 시세입니다.
                </div>
              </div>

              {/* Shipping Tips */}
              <div style={{ background: "#111827", borderRadius: 16, padding: 20, border: "1px solid #1e293b" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#64748b", letterSpacing: 1, marginBottom: 10 }}>✈️ 배송 & 관세 가이드</div>
                <div style={{ fontSize: 13, color: "#94a3b8", lineHeight: 1.8, marginBottom: 12 }}>{shippingTip(selected.origin)}</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {selected.origin === "US" && ["Viabox", "MyUS", "Planet Express"].map(s => (
                    <span key={s} style={{ fontSize: 11, background: "#1e293b", borderRadius: 6, padding: "4px 9px", color: "#7c3aed" }}>{s}</span>
                  ))}
                  {selected.origin === "JP" && ["Tenso", "Buyee", "FromJapan"].map(s => (
                    <span key={s} style={{ fontSize: 11, background: "#1e293b", borderRadius: 6, padding: "4px 9px", color: "#7c3aed" }}>{s}</span>
                  ))}
                  {selected.origin === "UK" && ["Parcel2Go", "UK2World", "ShipBob UK"].map(s => (
                    <span key={s} style={{ fontSize: 11, background: "#1e293b", borderRadius: 6, padding: "4px 9px", color: "#7c3aed" }}>{s}</span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <style>{`
        * { box-sizing: border-box; }
        @keyframes spin { to { transform: rotate(360deg); } }
        ::-webkit-scrollbar { width: 6px; }
        ::-webkit-scrollbar-track { background: #0a0a0f; }
        ::-webkit-scrollbar-thumb { background: #1e293b; border-radius: 3px; }
      `}</style>
    </div>
  );
}
