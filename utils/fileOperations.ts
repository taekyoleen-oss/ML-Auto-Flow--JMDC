/**
 * File operations — Save는 항상 로컬 다운로드로 저장
 */

export interface SaveOptions {
  extension: string;
  description: string;
  onSuccess?: (fileName: string) => void;
  onError?: (error: Error) => void;
}

/**
 * Save pipeline — 항상 로컬 다운로드로 저장 (브라우저 다운로드 폴더)
 */
export async function savePipeline(
  data: any,
  options: SaveOptions
): Promise<void> {
  try {
    const fileName = `${data.projectName && data.projectName.trim() ? data.projectName.trim() : 'pipeline'}${options.extension}`;
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    if (options.onSuccess) {
      options.onSuccess(fileName);
    }
  } catch (error: any) {
    if (options.onError) {
      options.onError(error instanceof Error ? error : new Error(String(error)));
    } else {
      throw error;
    }
  }
}

export interface LoadPipelineOptions {
  extension: string;
  onError?: (error: Error) => void;
  /** 시작 폴더(사용자가 OPEN > 폴더 설정으로 지정한 경우). 없으면 브라우저가 id로 마지막 폴더를 기억한다. */
  startIn?: FileSystemDirectoryHandle | null;
}

export async function loadPipeline(
  options: LoadPipelineOptions
): Promise<any> {
  try {
    if (!('showOpenFilePicker' in window)) {
      throw new Error(
        'File System Access API is not supported in this browser.'
      );
    }

    const [fileHandle] = await (window as any).showOpenFilePicker({
      // id를 주면 브라우저가 이 용도의 '마지막에 열었던 폴더'를 기억해 다음에 거기서 연다.
      id: 'ml-pipeline',
      ...(options.startIn ? { startIn: options.startIn } : {}),
      types: [
        {
          description: 'ML Pipeline Files',
          accept: {
            'application/json': [options.extension, '.ins', '.json'],
          },
        },
      ],
    });

    const file = await fileHandle.getFile();
    const content = await file.text();
    return JSON.parse(content);
  } catch (error: any) {
    if (error.name === 'AbortError') {
      // User cancelled the open dialog
      return null;
    }
    if (options.onError) {
      options.onError(error instanceof Error ? error : new Error(String(error)));
    } else {
      throw error;
    }
    return null;
  }
}
