import { describe, expect, it } from 'vitest';
import { buildOrUpdateXmpXml } from '../electron/services/cullingService';

describe('buildOrUpdateXmpXml', () => {
  it('tạo mới file XMP hợp lệ cho Lightroom với sao và nhãn màu', () => {
    const xml = buildOrUpdateXmpXml(null, 5, 'Green');
    expect(xml).toContain('xmp:Rating="5"');
    expect(xml).toContain('xmp:Label="Green"');
    expect(xml).toContain('xmlns:xmp="http://ns.adobe.com/xap/1.0/"');
  });

  it('cập nhật sao/màu mà vẫn giữ nguyên thông số chỉnh màu Lightroom (crs:*)', () => {
    const existing = `<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
   xmlns:xmp="http://ns.adobe.com/xap/1.0/"
   xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   xmp:Rating="2"
   xmp:Label="Yellow"
   crs:Exposure2012="+0.50"/>
 </rdf:RDF>
</x:xmpmeta>`;
    const updated = buildOrUpdateXmpXml(existing, 4, 'Red');
    expect(updated).toContain('xmp:Rating="4"');
    expect(updated).toContain('xmp:Label="Red"');
    expect(updated).toContain('crs:Exposure2012="+0.50"');
  });

  it('giới hạn Rating trong khoảng 0..5 và xoá Label khi null', () => {
    const existing = `<rdf:Description rdf:about="" xmp:Rating="3" xmp:Label="Blue"/>`;
    const updated = buildOrUpdateXmpXml(existing, 9, null);
    expect(updated).toContain('xmp:Rating="5"');
    expect(updated).not.toContain('xmp:Label=');
  });

  it('chèn Rating, Label và xmlns:xmp hợp lệ vào thẻ tự đóng <rdf:Description .../> chưa có xmp:*', () => {
    const existing = `<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" crs:Exposure2012="+0.25"/>
 </rdf:RDF>
</x:xmpmeta>`;
    const updated = buildOrUpdateXmpXml(existing, 4, 'Green');
    expect(updated).toContain('xmlns:xmp="http://ns.adobe.com/xap/1.0/"');
    expect(updated).toContain('xmp:Rating="4"');
    expect(updated).toContain('xmp:Label="Green"');
    expect(updated).toContain('crs:Exposure2012="+0.25"');
    // Thẻ tự đóng phải giữ dấu `/>` ở cuối, không được sinh cú pháp lỗi `/" ...>`
    expect(updated).not.toMatch(/\/\s*\n\s*xmp:/);
    expect(updated).toMatch(/xmp:Label="Green"\/>/);
  });
});
