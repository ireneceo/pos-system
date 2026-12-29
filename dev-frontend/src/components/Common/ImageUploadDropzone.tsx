import React, { useState, useRef, DragEvent, ChangeEvent } from 'react';
import styled from 'styled-components';

import { getAuthToken } from '../../utils/auth';
interface ImageUploadDropzoneProps {
  value: string;
  onChange: (imageUrl: string) => void;
  label?: string;
  helpText?: string;
  maxSize?: number; // in MB
  previewSize?: number; // in pixels
  showRemoveButton?: boolean;
  changeButtonText?: string;
  removeButtonText?: string;
  imageAltText?: string;
  /** QR 결제 이미지처럼 정사각형이어야 하는 업로드에서만 true.
   *  정사각에서 크게 벗어나면(QR 아닌 사진 등) 업로드 전 경고/확인. (Owner-1) */
  squareHint?: boolean;
  /** 올리는 칸 안쪽 글 — 화면이 자기 번역을 넘긴다. 안 넘기면 예전 영어 그대로 */
  texts?: { idle?: string; drop?: string; uploading?: string; formats?: string };
}

const Container = styled.div`
  margin-bottom: 16px;
`;

const Label = styled.label`
  display: block;
  font-size: 13px;
  font-weight: 500;
  color: #4B5563;
  margin-bottom: 8px;
  text-transform: uppercase;
  letter-spacing: 0.3px;
`;

const HelpText = styled.p`
  font-size: 12px;
  color: #8898AA;
  margin-top: 4px;
  margin-bottom: 16px;
`;

const DropzoneWrapper = styled.div`
  display: flex;
  align-items: center;
  gap: 24px;
`;

const DropzoneArea = styled.div<{ isDragging: boolean; hasImage: boolean; isUploading: boolean }>`
  width: ${props => props.hasImage ? '150px' : '100%'};
  height: 150px;
  border: 2px dashed ${props => props.isDragging ? '#635BFF' : '#64748B'};
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: ${props => props.isDragging ? 'rgba(99, 91, 255, 0.05)' : '#F1F4F8'};
  cursor: ${props => props.isUploading ? 'wait' : 'pointer'};
  transition: all 0.2s;
  overflow: hidden;
  position: relative;
  opacity: ${props => props.isUploading ? 0.7 : 1};

  &:hover {
    border-color: ${props => props.hasImage ? '#64748B' : '#635BFF'};
    background: ${props => props.hasImage ? '#F1F4F8' : 'rgba(99, 91, 255, 0.03)'};
  }

  img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }
`;

const DropzoneContent = styled.div`
  text-align: center;
  padding: 20px;
  pointer-events: none;
`;


const DropzoneText = styled.p`
  color: #4B5563;
  font-size: 14px;
  margin-bottom: 8px;
  font-weight: 500;
`;

const DropzoneSubtext = styled.p`
  color: #6B7280;
  font-size: 12px;
`;

const ButtonGroup = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
`;

const UploadButton = styled.label<{ disabled?: boolean }>`
  padding: 8px 16px;
  border: 1px solid #635BFF;
  border-radius: 6px;
  font-size: 14px;
  font-weight: 500;
  color: #635BFF;
  cursor: ${props => props.disabled ? 'wait' : 'pointer'};
  transition: all 0.2s;
  display: inline-block;
  text-align: center;
  opacity: ${props => props.disabled ? 0.5 : 1};

  &:hover {
    background: ${props => props.disabled ? 'transparent' : '#635BFF'};
    color: ${props => props.disabled ? '#635BFF' : 'white'};
  }

  input {
    display: none;
  }
`;

const RemoveButton = styled.button`
  padding: 8px 16px;
  border: 1px solid #DC2626;
  border-radius: 6px;
  font-size: 14px;
  font-weight: 500;
  color: #DC2626;
  background: white;
  cursor: pointer;
  transition: all 0.2s;

  &:hover {
    background: #DC2626;
    color: white;
  }
`;

const HiddenInput = styled.input`
  display: none;
`;

const LoadingSpinner = styled.div`
  width: 24px;
  height: 24px;
  border: 3px solid #C7CED6;
  border-top-color: #635BFF;
  border-radius: 50%;
  animation: spin 1s linear infinite;

  @keyframes spin {
    to { transform: rotate(360deg); }
  }
`;

/**
 * 이미지 URL인지 확인 (base64가 아닌 URL 형식)
 */
/**
 * API base URL 가져오기
 */
const getApiBaseUrl = (): string => {
  // 환경에 따라 API URL 결정
  if (window.location.hostname === 'localhost') {
    return 'http://localhost:3000';
  }
  if (window.location.hostname === 'dev.purplehere.com') {
    return 'https://dev.purplehere.com';
  }
  // 운영: 현재 페이지와 같은 origin 사용 (apex/www 무관). apex 하드코딩 시
  // www.purplehere.com 접속자는 업로드가 cross-origin 이 되어 CORS 차단됐음.
  return window.location.origin;
};

const ImageUploadDropzone: React.FC<ImageUploadDropzoneProps> = ({
  value,
  onChange,
  label = 'Logo Upload',
  helpText = 'Upload an image for your logo',
  maxSize = 10,
  previewSize = 150,
  showRemoveButton = true,
  changeButtonText = 'Change Image',
  removeButtonText = 'Remove Image',
  imageAltText = 'Uploaded',
  squareHint = false,
  texts
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dropzoneRef = useRef<HTMLDivElement>(null);

  /**
   * 이미지를 서버에 업로드하고 URL 반환
   */
  const uploadImageToServer = async (base64Image: string): Promise<string | null> => {
    try {
      const token = getAuthToken();
      const response = await fetch(`${getApiBaseUrl()}/api/upload/image`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ image: base64Image })
      });

      const data = await response.json();
      if (data.success) {
        return data.data.original; // 원본 이미지 URL 반환
      } else {
        console.error('Image upload failed:', data.message);
        return null;
      }
    } catch (error) {
      console.error('Image upload error:', error);
      return null;
    }
  };

  const validateAndProcessFile = async (file: File) => {
    // Validate file type — accept HEIC too (iPhone), browsers report as image/heic or image/heif
    const isImage = file.type.startsWith('image/') || /\.(heic|heif)$/i.test(file.name);
    if (!isImage) {
      alert('Please upload an image file');
      return;
    }

    // Hard upper bound only — canvas downscale + JPEG 0.85 compresses 7MB phone photos to ~150KB.
    // nginx client_max_body_size is 10M, base64 expands ~1.33×, so original ≤ 7MB is always safe.
    const HARD_LIMIT_MB = Math.max(maxSize, 15);
    if (file.size > HARD_LIMIT_MB * 1024 * 1024) {
      alert(`Image too large (max ${HARD_LIMIT_MB}MB)`);
      return;
    }

    // HEIC/HEIF: browsers can't decode in canvas — surface a clear message instead of silent fail
    if (/\.(heic|heif)$/i.test(file.name) || /heic|heif/i.test(file.type)) {
      alert('HEIC/HEIF format is not supported. Please convert to JPG or PNG and try again.');
      return;
    }

    setIsUploading(true);

    // SVG: upload as-is without canvas processing
    if (file.type === 'image/svg+xml') {
      const reader = new FileReader();
      reader.onload = async (event) => {
        const base64 = event.target?.result as string;
        const imageUrl = await uploadImageToServer(base64);
        setIsUploading(false);
        if (imageUrl) {
          onChange(imageUrl);
        } else {
          alert('Failed to upload image. Please try again.');
        }
      };
      reader.readAsDataURL(file);
      return;
    }

    // Raster images: compress and resize
    const reader = new FileReader();
    reader.onload = async (event) => {
      const img = new Image();
      img.onload = async () => {
        // QR 결제 이미지 검증 (Owner-1): QR 코드는 정사각형. 비율이 1:1 에서 크게
        // 벗어나면(가로/세로 사진 등) QR 이 아닐 가능성이 높아 경고 후 확인받는다.
        if (squareHint && img.width && img.height) {
          const ratio = img.width / img.height;
          if (ratio < 0.8 || ratio > 1.25) {
            const proceed = window.confirm(
              'This image is not square — QR codes are usually square.\n' +
              'A non-QR photo may have been selected by mistake. Upload anyway?'
            );
            if (!proceed) { setIsUploading(false); return; }
          }
        }

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setIsUploading(false);
          return;
        }

        // Calculate new dimensions (max 1200x1200 for uploads)
        const maxDimension = 1200;
        let width = img.width;
        let height = img.height;

        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = (height / width) * maxDimension;
            width = maxDimension;
          } else {
            width = (width / height) * maxDimension;
            height = maxDimension;
          }
        }

        canvas.width = width;
        canvas.height = height;

        ctx.drawImage(img, 0, 0, width, height);

        // Preserve PNG format for transparency support, compress JPEG otherwise
        const isPng = file.type === 'image/png';
        const compressedBase64 = isPng
          ? canvas.toDataURL('image/png')
          : canvas.toDataURL('image/jpeg', 0.85);

        const imageUrl = await uploadImageToServer(compressedBase64);

        setIsUploading(false);

        if (imageUrl) {
          onChange(imageUrl);
        } else {
          alert('Failed to upload image. Please try again.');
        }
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isUploading) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    // Only set dragging to false if we're leaving the dropzone itself
    if (e.currentTarget === dropzoneRef.current) {
      setIsDragging(false);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    if (isUploading) return;

    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      validateAndProcessFile(files[0]);
    }
  };

  const handleFileSelect = (e: ChangeEvent<HTMLInputElement>) => {
    if (isUploading) return;

    const files = e.target.files;
    if (files && files.length > 0) {
      validateAndProcessFile(files[0]);
    }
    // Reset input value to allow re-selecting the same file
    e.target.value = '';
  };

  const handleDropzoneClick = () => {
    if (!value && !isUploading) {
      fileInputRef.current?.click();
    }
  };

  const handleRemove = () => {
    onChange('');
  };

  // 이미지 소스 결정 (URL이면 API base URL 추가)
  const getImageSrc = (imageValue: string): string => {
    if (!imageValue) return '';
    if (imageValue.startsWith('http')) return imageValue;
    if (imageValue.startsWith('/uploads/')) {
      return `${getApiBaseUrl()}${imageValue}`;
    }
    // base64 또는 기타 형식은 그대로 반환
    return imageValue;
  };

  return (
    <Container>
      {label && <Label>{label}</Label>}
      {helpText && <HelpText>{helpText}</HelpText>}

      <DropzoneWrapper>
        <DropzoneArea
          ref={dropzoneRef}
          isDragging={isDragging}
          hasImage={!!value}
          isUploading={isUploading}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          onClick={handleDropzoneClick}
        >
          {isUploading ? (
            <DropzoneContent>
              <LoadingSpinner />
              <DropzoneText style={{ marginTop: '12px' }}>{texts?.uploading ?? 'Uploading...'}</DropzoneText>
            </DropzoneContent>
          ) : value ? (
            <img src={getImageSrc(value)} alt={imageAltText} />
          ) : (
            <DropzoneContent>
              <DropzoneText>
                {isDragging ? (texts?.drop ?? 'Drop image here') : (texts?.idle ?? 'Drag & drop or click to upload')}
              </DropzoneText>
              <DropzoneSubtext>
                {texts?.formats ?? `PNG, JPG, GIF up to ${maxSize}MB`}
              </DropzoneSubtext>
            </DropzoneContent>
          )}
        </DropzoneArea>

        {value && !isUploading && (
          <ButtonGroup>
            <UploadButton disabled={isUploading}>
              {changeButtonText}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileSelect}
                disabled={isUploading}
              />
            </UploadButton>
            {showRemoveButton && (
              <RemoveButton onClick={handleRemove} disabled={isUploading}>
                {removeButtonText}
              </RemoveButton>
            )}
          </ButtonGroup>
        )}
      </DropzoneWrapper>

      {!value && !isUploading && (
        <HiddenInput
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileSelect}
        />
      )}
    </Container>
  );
};

export default ImageUploadDropzone;
