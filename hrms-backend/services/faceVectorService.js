const EXPECTED_VECTOR_LENGTH = 128;
const parsedEnvThreshold = Number.parseFloat(process.env.FACE_MATCH_THRESHOLD);
const DEFAULT_FACE_THRESHOLD =
  Number.isFinite(parsedEnvThreshold) && parsedEnvThreshold > 0.1 && parsedEnvThreshold <= 1.0
    ? parsedEnvThreshold
    : 0.45;

class FaceVectorService {
  static getDefaultThreshold() {
    return DEFAULT_FACE_THRESHOLD;
  }

  static isValidVector(vec) {
    if (!Array.isArray(vec) || vec.length !== EXPECTED_VECTOR_LENGTH) {
      return false;
    }
    let normSq = 0;
    for (let i = 0; i < vec.length; i++) {
      const val = vec[i];
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        return false;
      }
      normSq += val * val;
    }
    return normSq > 0;
  }

  // Tính khoảng cách Euclid giữa 2 vector đặc trưng khuôn mặt 128 chiều
  // d = sqrt( sum( (vec1[i] - vec2[i]) ^ 2 ) )
  static calculateEuclideanDistance(vec1, vec2) {
    if (!this.isValidVector(vec1) || !this.isValidVector(vec2)) {
      throw new Error('Vector khuôn mặt không hợp lệ (yêu cầu mảng 128 số hợp lệ).');
    }
    let sum = 0;
    for (let i = 0; i < vec1.length; i++) {
      const diff = vec1[i] - vec2[i];
      sum += diff * diff;
    }
    return Math.sqrt(sum);
  }

  // So sánh 2 khuôn mặt có thuộc về cùng một người hay không
  // Ngưỡng mặc định 0.45 (chặt hơn 0.60 để tránh nhận nhầm khuôn mặt người châu Á trên face-api.js)
  // Có thể tinh chỉnh qua biến môi trường FACE_MATCH_THRESHOLD (vd: 0.40 - 0.48)
  static compareFace(vec1, vec2, threshold = DEFAULT_FACE_THRESHOLD) {
    const distance = this.calculateEuclideanDistance(vec1, vec2);
    const isMatch = distance <= threshold;
    console.log(
      `[FaceVectorService] Calculated distance: ${distance.toFixed(4)} (threshold: ${threshold}) -> ${isMatch ? 'MATCH' : 'REJECT'}`
    );
    return isMatch;
  }
}
module.exports = FaceVectorService;
