const { Sequelize } = require('sequelize');
// 이 프로세스가 «상시 떠 있는 서버»인가 — pm2 가 띄우는 server.js 만 해당한다.
//   스크립트(마이그·검사·일회성 도구)는 여기서 false 가 되어 작은 풀을 쓴다.
//   ⚠ pm2 로 띄우면 process.argv[1] 은 server.js 가 아니라 pm2 의 ProcessContainerFork.js 다
//   (pm2 는 process.title 만 «node …/server.js» 로 바꾼다). 그래서 2026-09-17 부터 운영·개발 서버가
//   **풀 5개**로 돌았다 — 발주 7건 «전체 확정»(동시 7요청) 한 번에 연결이 바닥나 서버 전체가 1분 멈춤
//   (운영 2026-11-02 15:41:30~15:42:30 UTC · 개발 재현 ConnectionAcquireTimeoutError). 진입 모듈(require.main)도 본다.
const IS_LONG_RUNNING_SERVER = [process.argv[1], require.main && require.main.filename]
  .some(f => /(^|[\\/])server\.js$/.test(f || ''));


// 서버 풀 크기 — 개발서버 MySQL 은 접속 50개를 다른 솔루션과 나눠 쓴다(상시 ~25개). 서버 20 + 검사 5 + 백업(mysqldump) 2 면
//   천장을 넘겨 «Too many connections» 로 배포 검사가 떨어진다(2026-12-26). 개발만 12 — 운영은 20 그대로.
//   배포 검사 전용 백엔드(scripts/gate-stack.js)는 개발 백엔드와 같이 떠 있으므로 DB_POOL_MAX 로 더 작게 쓴다(개발에서만 읽음 · 2~12).
const serverPoolMax = () => {
  if (process.env.NODE_ENV !== 'development') return 20;
  const n = Number(process.env.DB_POOL_MAX);
  return Number.isInteger(n) && n >= 2 && n <= 12 ? n : 12;
};

// 간단한 .env 파일 로드 (Codespace에서는 env-loader 사용)
if (process.env.CODESPACES === 'true' || process.env.CODESPACE_NAME) {
  // Codespace 환경: env-loader 사용 (.env.codespace 로드)
  require('./env-loader')();
} else {
  // 일반 환경: 기본 .env 파일 로드
  require('dotenv').config();
}

// 환경 변수에서 직접 가져오기 (필수)
if (!process.env.DB_HOST || !process.env.DB_NAME || !process.env.DB_USER || !process.env.DB_PASSWORD) {
  console.error('✗ 필수 환경변수가 설정되지 않았습니다!');
  console.error('   필요한 변수: DB_HOST, DB_NAME, DB_USER, DB_PASSWORD');
  console.error('   .env 파일을 확인하세요.');
  process.exit(1);
}

const dbConfig = {
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT) || 3306,
  database: process.env.DB_NAME,
  username: process.env.DB_USER,
  password: process.env.DB_PASSWORD
};

console.log('📊 데이터베이스 설정:');
console.log(`   Host: ${dbConfig.host}`);
console.log(`   Port: ${dbConfig.port}`);
console.log(`   Database: ${dbConfig.database}`);
console.log(`   User: ${dbConfig.username}`);
console.log(`   Pool max: ${IS_LONG_RUNNING_SERVER ? serverPoolMax() : 5} (${IS_LONG_RUNNING_SERVER ? "server" : "script"})`);

// 연결 상태 추적
let isConnected = false;
let connectionAttempts = 0;
const MAX_CONNECTION_ATTEMPTS = 5;
let reconnectTimer = null;

// Sequelize 인스턴스 생성 - 최적화된 설정
const sequelize = new Sequelize(
  dbConfig.database,
  dbConfig.username,
  dbConfig.password,
  {
    host: dbConfig.host,
    port: dbConfig.port,
    dialect: 'mysql',
    logging: process.env.NODE_ENV === 'production' ? false : (msg) => {
      // 프로덕션에서는 에러만 로깅
      if (msg.includes('ERROR') || msg.includes('timeout') || msg.includes('connection')) {
        console.error('🔴 DB Query Error:', msg);
      }
    },
    dialectOptions: {
      connectTimeout: 60000, // 1분 타임아웃 (초기 연결)
      // MySQL 이 재시작돼 로그인 기억(caching_sha2 캐시)이 비면 첫 로그인에 서버 공개키가 필요하다.
      //   mysql2 3.27 부터 기본이 «받지 않음» 이라, 없으면 그 뒤 백엔드 재시작이 DB 로그인에서 막힌다(3.14 까지는 늘 받았음).
      allowPublicKeyRetrieval: true,
      multipleStatements: true,
      // 타임존 설정
      timezone: '+00:00', // UTC 사용
      // SSL 설정 (필요시)
      ssl: process.env.DB_SSL === 'true' ? {
        rejectUnauthorized: false
      } : false,
      // MySQL 연결 안정성 향상 옵션
      dateStrings: false,
      typeCast: true
    },
    // Connection Pool 최적화 - 동시 요청 처리 능력 향상
    //
    // ⚠ 일회성 스크립트는 서버와 같은 크기의 풀을 쓰면 안 된다 (2026-09-17 배포 중단 사고).
    //   이 개발서버의 MySQL `max_connections` 는 **50** 이고 PlanQ·Lingo 가 같이 산다(상시 ~32개 사용).
    //   배포 게이트는 마이그 95개를 **줄줄이** 돌린 직후 health-check 를 돌리는데, 스크립트마다
    //   max 20 · min 2 짜리 풀을 열면 천장(50)에 부딪혀 «Too many connections» 로 검사 하나가
    //   떨어진다 — 코드가 멀쩡한데 배포가 막힌다(실측: Max_used 51, Aborted_connects 195).
    //   서버(server.js)만 큰 풀이 필요하다. 한 번 돌고 끝나는 스크립트는 작게 쓴다.
    pool: {
      max: IS_LONG_RUNNING_SERVER ? serverPoolMax() : 5,
      min: IS_LONG_RUNNING_SERVER ? 2 : 0,
      acquire: 60000, // 연결 획득 타임아웃 (1분)
      idle: 10000, // 유휴 연결 타임아웃 (10초)
      evict: 1000, // 연결 체크 간격 (1초)
      handleDisconnects: true // 자동 재연결
    },
    // 재시도 로직 강화
    retry: {
      match: [
        /ETIMEDOUT/,
        /EHOSTUNREACH/,
        /ECONNRESET/,
        /ECONNREFUSED/,
        /ESOCKETTIMEDOUT/,
        /EPIPE/,
        /EAI_AGAIN/,
        /SequelizeConnectionError/,
        /SequelizeConnectionRefusedError/,
        /SequelizeHostNotFoundError/,
        /SequelizeHostNotReachableError/,
        /SequelizeInvalidConnectionError/,
        /SequelizeConnectionTimedOutError/,
        /Connection lost/,
        /Lost connection to MySQL server/,
        /MySQL server has gone away/,
        /Too many connections/,
        /ER_LOCK_WAIT_TIMEOUT/,
        /ER_LOCK_DEADLOCK/
      ],
      max: 5 // 재시도 횟수 증가 (기존 3 -> 5)
    },
    // 쿼리 실행 옵션
    query: {
      raw: false
    },
    // 트랜잭션 격리 수준
    transactionType: 'IMMEDIATE',
    isolationLevel: Sequelize.Transaction.ISOLATION_LEVELS.READ_COMMITTED
  }
);

// 연결 테스트 및 상태 관리
const testConnection = async (retry = false) => {
  try {
    await sequelize.authenticate();
    isConnected = true;
    connectionAttempts = 0;
    
    if (retry) {
      console.log('✓ MySQL 데이터베이스 재연결 성공!');
    } else {
      console.log('✓ MySQL 데이터베이스 연결 성공!');
    }
    
    // 연결 상태 확인 (프로덕션에서는 로깅 안 함)
    if (process.env.NODE_ENV === 'development') {
      try {
        const poolStatus = sequelize.connectionManager.pool;
        if (poolStatus) {
          const poolInfo = {
            size: poolStatus.size || 0,
            available: poolStatus.available || 0,
            using: poolStatus.using ? poolStatus.using.length : 0,
            waiting: poolStatus.waiting ? poolStatus.waiting.length : 0
          };
          console.log(`📊 Connection Pool 상태:`, poolInfo);
        }
      } catch (e) {
        // Pool 정보 접근 실패는 무시
      }
    }
    
    return true;
  } catch (error) {
    isConnected = false;
    connectionAttempts++;
    
    console.error(`✗ MySQL 연결 실패 (시도 ${connectionAttempts}/${MAX_CONNECTION_ATTEMPTS}):`, error.message);
    console.error('   연결 시도 정보:');
    console.error(`   Host: ${dbConfig.host}:${dbConfig.port}`);
    console.error(`   Database: ${dbConfig.database}`);
    console.error(`   User: ${dbConfig.username}`);
    
    // 자동 재연결 시도
    if (connectionAttempts < MAX_CONNECTION_ATTEMPTS && retry) {
      const delay = Math.min(1000 * Math.pow(2, connectionAttempts), 30000); // 지수 백오프 (최대 30초)
      console.log(`   ${delay/1000}초 후 재연결 시도...`);
      
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      
      reconnectTimer = setTimeout(() => {
        testConnection(true);
      }, delay);
    }
    
    return false;
  }
};

// 연결 상태 확인 함수
const checkConnection = async () => {
  try {
    await sequelize.authenticate();
    return true;
  } catch (error) {
    return false;
  }
};

// 주기적 연결 상태 확인 (5분마다)
if (process.env.NODE_ENV === 'production') {
  setInterval(async () => {
    const connected = await checkConnection();
    if (!connected && isConnected) {
      console.warn('⚠️ DB 연결이 끊어졌습니다. 재연결 시도 중...');
      isConnected = false;
      await testConnection(true);
    } else if (connected && !isConnected) {
      console.log('✓ DB 연결이 복구되었습니다.');
      isConnected = true;
    }
  }, 5 * 60 * 1000); // 5분마다
}

// 이벤트 리스너 등록 (pool이 있는 경우)
try {
  const pool = sequelize.connectionManager.pool;
  if (pool && typeof pool.on === 'function') {
    pool.on('acquire', (connection) => {
      // 연결 획득 시 로깅 (개발 환경에서만)
      if (process.env.NODE_ENV === 'development') {
        console.log('📥 DB 연결 획득');
      }
    });

    pool.on('release', (connection) => {
      // 연결 해제 시 로깅 (개발 환경에서만)
      if (process.env.NODE_ENV === 'development') {
        console.log('📤 DB 연결 해제');
      }
    });

    pool.on('error', (error) => {
      console.error('🔴 DB Connection Pool 에러:', error.message);
      isConnected = false;
      
      // 에러 발생 시 재연결 시도
      if (!reconnectTimer) {
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          testConnection(true);
        }, 5000); // 5초 후 재연결
      }
    });
  }
} catch (e) {
  // Pool 이벤트 리스너 등록 실패는 무시
  console.warn('⚠️ Pool 이벤트 리스너 등록 실패 (무시됨):', e.message);
}

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('🛑 데이터베이스 연결 종료 중...');
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
  }
  await sequelize.close();
  console.log('✓ 데이터베이스 연결이 종료되었습니다.');
});

process.on('SIGINT', async () => {
  console.log('🛑 데이터베이스 연결 종료 중...');
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
  }
  await sequelize.close();
  console.log('✓ 데이터베이스 연결이 종료되었습니다.');
});

// 초기 연결 테스트
testConnection();

module.exports = {
  sequelize,
  Sequelize,
  testConnection,
  checkConnection,
  isConnected: () => isConnected
};
