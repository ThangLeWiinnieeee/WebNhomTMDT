import axios from 'axios';
import { toast } from 'sonner';

const axiosInstance = axios.create({
  baseURL: import.meta.env.VITE_BACKEND_URL || 'http://localhost:5001', // URL backend của bạn
  withCredentials: true, // Gửi cookie cùng với request
  headers: {
    'Content-Type': 'application/json',
  },
});

const REFRESH_URL = '/account/refresh';

// Single-flight: nhiều request cùng dính 401 thì chỉ gọi refresh MỘT lần,
// tất cả cùng chờ chung một promise.
let refreshPromise = null;

const refreshAccessToken = async () => {
  if (!refreshPromise) {
    refreshPromise = axiosInstance
      .post(REFRESH_URL)
      .then((res) => {
        // Interceptor success đã bóc body, nên res chính là payload
        localStorage.setItem('token', res.accessToken);
        if (res.user) localStorage.setItem('user', JSON.stringify(res.user));
        return res.accessToken;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
};

const clearAuthAndRedirect = () => {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  localStorage.removeItem('persist:auth');
  if (!window.location.pathname.startsWith('/login')) {
    toast.error('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.');
    window.location.href = '/login';
  }
};

axiosInstance.interceptors.request.use(
  (config) => {
    // Thêm token vào header nếu có
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

axiosInstance.interceptors.response.use(
  (response) => {
    // Xử lý response thành công
    const data = response.data;
    
    // Kiểm tra nếu backend trả về code: 'error'
    if (data && data.code === 'error') {
      // Reject để thunk catch được lỗi
      return Promise.reject(data);
    }
    
    return data;
  },
  async (error) => {
    // Xử lý lỗi network hoặc lỗi không có response
    if (!error.response) {
      toast.error('Không thể kết nối đến server. Kiểm tra kết nối mạng.');
      return Promise.reject({ code: 'error', message: 'Network Error' });
    }

    const data = error.response.data || { code: 'error', message: 'Có lỗi xảy ra' };
    const original = error.config || {};

    // Access token hết hạn (1h): xin token mới bằng refresh token trong cookie
    // rồi chạy lại đúng request đó. _retry chặn lặp vô hạn, và không refresh cho
    // chính lời gọi refresh.
    if (
      error.response.status === 401 &&
      !original._retry &&
      !original.url?.includes(REFRESH_URL)
    ) {
      original._retry = true;
      try {
        // Token mới đã được ghi vào localStorage; request interceptor sẽ tự gắn
        // vào header khi chạy lại request này.
        await refreshAccessToken();
        return axiosInstance(original);
      } catch {
        clearAuthAndRedirect();
      }
    }

    // Interceptor reject thẳng body, nhưng nhiều nơi đọc theo kiểu axios gốc
    // (error.response.data.message). Gắn kèm để cả hai cách đọc đều ra message thật.
    return Promise.reject({ ...data, response: { data, status: error.response.status } });
  }
);

export default axiosInstance;