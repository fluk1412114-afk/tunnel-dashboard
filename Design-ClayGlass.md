# Obsidian Clay Glass: Design System

Version: 1.0
Style: Soft clay, clear glass, spectral refraction, friendly premium
Modes: Light (Pearl Clay) and Dark (Smoked Clay) in one system
Reference: example code and color tokens only. No reference images.
Base ratio: Obsidian Prism 70%, Clay 30%

---

## 1. Concept

Obsidian Clay Glass คือการเอาแกนของ Obsidian Prism คือพื้นที่ว่างเยอะ จุดโฟกัสเดียว และสีจัดที่เกิดจากการหักเหของแสงเท่านั้น มาผสมกับรูปทรงดินปั้นด้านนุ่ม ขอบมน และเงาฟุ้ง ผลลัพธ์คือความพรีเมี่ยมที่เป็นมิตรขึ้น จับต้องได้ขึ้น แต่ยังนิ่งและไม่การ์ตูน

โหมดสว่างคือโหมดหลักของสไตล์นี้ ดินครีมและบลัชบนพื้นมุกอุ่น ส่วนโหมดมืดคือดินชาร์โคลและเทาปรมควัน ไม่ใช่แค่กลับสี

### Core rules

1. **Spectral edge only**: สีสดทุกจุดต้องอธิบายได้ว่าเกิดจากการหักเหของแสง อยู่แค่ขอบแก้ว เส้นบาง ลำแสง และ rim ตอน hover
2. **Clay is matte, glass is clear**: ดินด้าน ไม่มีเงาสะท้อนจัด แก้วใสหรือฝ้าบาง ความต่างของวัสดุคือเอกลักษณ์หลัก
3. **Soft geometry**: ขอบมนทุกอย่าง ไม่มีมุมแหลมใน UI ยกเว้นเหลี่ยมของแก้วหรือปริซึม
4. **One focal point**: หนึ่งฉากมีจุดหักเหของแสงเด่นจุดเดียว
5. **Negative space first**: เว้นพื้นที่ว่างเยอะ ตัวหนังสือแยกจากจุดโฟกัสชัด
6. **Muted earth clay**: สีดินต้องหม่นและอุ่น ห้ามพาสเทลหวานหรือสีลูกกวาด
7. **Calm motion**: โมชั่นช้า นุ่ม มีแรงกดยุบเล็กน้อยแบบดิน แต่ไม่เด้งการ์ตูน

---

## 2. Color tokens

### Light: Pearl Clay

| Token | Value | Use |
| --- | --- | --- |
| `--bg` | `#F7F3EE` | พื้นหลังหลัก มุกอุ่น |
| `--bg-soft` | `#F1E9E0` | พื้นหลัง section สลับ |
| `--clay` | `#EFE3D6` | พื้นผิวการ์ดดินครีม |
| `--clay-deep` | `#E2CDBB` | ดินชั้นลึก รูปทรงรอง |
| `--blush` | `#D9AE9C` | ดินบลัช ใช้เป็นรูปทรงหรือ accent เงียบ |
| `--taupe` | `#A68B78` | รายละเอียดรอง เส้น เสียงโทนกลาง |
| `--text` | `#211D1A` | ตัวหนังสือหลัก |
| `--text-muted` | `#7A6F66` | ตัวหนังสือรอง |
| `--glass` | `rgba(255,255,255,0.55)` | พื้นผิวแก้วฝ้า |
| `--border` | `rgba(33,29,26,0.08)` | เส้นขอบบาง |
| `--shadow-clay` | `rgba(166,139,120,0.28)` | เงาดิน โทนอุ่น ไม่ใช้เงาดำ |
| `--scrim` | `linear-gradient(90deg, rgba(247,243,238,0.92), transparent)` | ไล่พื้นหลังฝั่งตัวหนังสือเมื่อทับวิชวล |

### Dark: Smoked Clay

| Token | Value | Use |
| --- | --- | --- |
| `--bg` | `#0D0B0A` | พื้นหลังหลัก ดำอุ่น |
| `--bg-soft` | `#141110` | พื้นหลัง section สลับ |
| `--clay` | `#26201D` | พื้นผิวการ์ดดินชาร์โคล |
| `--clay-deep` | `#332A26` | ดินชั้นลึก รูปทรงรอง |
| `--blush` | `#6E5245` | ดินน้ำตาลรมควัน accent เงียบ |
| `--taupe` | `#8A7668` | รายละเอียดรอง |
| `--text` | `#F5EFE8` | ตัวหนังสือหลัก |
| `--text-muted` | `#A99B8F` | ตัวหนังสือรอง |
| `--glass` | `rgba(255,255,255,0.08)` | พื้นผิวแก้วรมควัน |
| `--border` | `rgba(245,239,232,0.10)` | เส้นขอบบาง |
| `--shadow-clay` | `rgba(0,0,0,0.55)` | เงาดินโหมดมืด |
| `--scrim` | `linear-gradient(90deg, rgba(13,11,10,0.92), transparent)` | ไล่พื้นหลังฝั่งตัวหนังสือเมื่อทับวิชวล |

### Spectral

ใช้เฉพาะขอบแก้ว เส้นบาง 1px ลำแสง และ rim ตอน hover ห้ามใช้เป็นพื้นหลัง พื้นปุ่ม หรือไล่สีตัวหนังสือทั้งบรรทัด

```css
--spectral: linear-gradient(90deg,
  #FF8A7A, #FFD166, #8CE8C3, #7DD3FC, #C4B5FD);
```

สัดส่วนสีในหน้า: พื้นและดินโทนอุ่นประมาณ 85%, ตัวหนังสือและรายละเอียดเทาอุ่น 10%, สีหักเหไม่เกิน 5%

---

## 3. Typography

- Display ภาษาอังกฤษ: ฟอนต์ geometric หรือ humanist น้ำหนัก 500 ถึง 650 ขอบตัวอักษรไม่แหลมจัด ขนาดใหญ่ letter-spacing ติดลบเล็กน้อย
- Body ภาษาไทย: ฟอนต์ไทยอ่านง่าย น้ำหนัก 400 ถึง 500 บรรทัดสั้น ไม่เกินสองบรรทัดต่อย่อหน้าใน hero
- Label: ตัวพิมพ์เล็กอังกฤษหรือไทยสั้นๆ letter-spacing กว้าง สี `--text-muted` ใช้กำกับ section และการ์ด
- Headline หนึ่งฉากมีประโยคเดียวจบ ไม่ใช้คำโฆษณาเยอะ
- ห้ามฟอนต์ลายมือ ฟอนต์กลมการ์ตูน หรือ serif แฟชั่น เพราะจะดึงออกจาก Clay Glass

ขนาดแนะนำ: Display 56 ถึง 96px, H2 32 ถึง 44px, Body 16 ถึง 18px, Label 12 ถึง 13px

---

## 4. Shape, shadow, and material

### Radius

| Element | Radius |
| --- | --- |
| Card ใหญ่ | 32px |
| Card เล็ก / panel | 24px |
| Button / chip / toggle | 999px |
| Input | 18px |
| รูปภาพหรือพื้นที่วิชวล | 28px |

### Clay shadow

เงาดินมีสามชั้น: เงาฟุ้งด้านล่าง แสงขอบด้านบน และเงายุบด้านในขอบล่าง ห้ามเงาคมหรือเงาดำหนักในโหมดสว่าง

```css
.clay-surface {
  background: var(--clay);
  border: 1px solid var(--border);
  border-radius: 32px;
  box-shadow:
    0 24px 48px var(--shadow-clay),
    inset 0 1px 0 rgba(255,255,255,0.65),
    inset 0 -12px 24px rgba(166,139,120,0.14);
}
```

โหมดมืดลดแสงขอบด้านในเหลือ `rgba(255,255,255,0.08)` และเงายุบใช้สีดำโปร่ง

### Glass

```css
.glass-chip {
  background: var(--glass);
  border: 1px solid var(--border);
  border-radius: 999px;
  backdrop-filter: blur(18px) saturate(1.2);
}
```

แก้วใช้กับ nav, chip, ปุ่มรอง, toggle และชั้นลอยเหนือดิน ไม่ใช้แก้วเป็นพื้นหลังทั้งหน้า

### Spectral rim

ขอบรุ้งเกิดตอน hover หรือเป็นเส้นคั่นบางเท่านั้น

```css
.spectral-rim {
  position: relative;
}
.spectral-rim::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  padding: 1px;
  background: var(--spectral);
  -webkit-mask: linear-gradient(#000 0 0) content-box,
                linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
          mask-composite: exclude;
  opacity: 0;
  transition: opacity 600ms ease;
  pointer-events: none;
}
.spectral-rim:hover::after { opacity: 0.85; }
```

---

## 5. Layout

- Container กว้างสุด 1200px ขอบข้างอย่างน้อย 24px บนมือถือ 64px บนเดสก์ท็อป
- ระยะ section 96 ถึง 160px บนเดสก์ท็อป 64 ถึง 96px บนมือถือ
- Hero: ตัวหนังสือฝั่งที่ว่าง จุดโฟกัสดินกับแก้วอีกฝั่ง หรือวิชวลเต็มพื้นที่แล้วตัวหนังสืออยู่บนพื้นที่ว่างของวิชวล
- ไม่มีคอมโพซิชันบังคับและไม่มีภาพต้นแบบ จัดวางอิสระขอแค่แยกตัวหนังสือจากจุดโฟกัสและมีพื้นที่หายใจ
- การ์ดสามใบใช้โครงสร้างเดียวกัน พื้นที่วิชวลสัดส่วนเดียวกัน สื่ออะไรก็ได้
- เส้น spectral บาง 1px คั่น section ได้บางจุด ไม่ใช้ทุก section

---

## 6. Components

### Navigation

แถบแก้วลอยขอบมนเต็ม pill โลโก้ซ้าย เมนูกลางหรือขวา ปุ่มสลับโหมดเป็น chip แก้วเขียนว่า ขาว / ดำ

### Buttons

- ปุ่มหลัก: พื้น `--text` ตัวหนังสือ `--bg` ขอบ pill เงาดินนุ่ม กดแล้วยุบ `scale(0.98)`
- ปุ่มรอง: แก้วฝ้า ขอบบาง ตัวหนังสือ `--text` hover แล้ว rim รุ้งค่อยๆ ปรากฏ
- ห้ามปุ่มสีสดหรือไล่สีรุ้ง

### Cards

พื้นดิน `--clay` ขอบมน 32px เงาสามชั้น พื้นที่วิชวลด้านบน label เลขและชื่ออังกฤษ หัวข้อไทยสั้น คำอธิบายหนึ่งถึงสองบรรทัด hover ยกขึ้น 4px ช้าๆ พร้อม spectral rim

### Toggle ขาว / ดำ

สลับ token ทั้งระบบพร้อมกัน ทั้งสีดิน วัสดุแก้ว เงา และพื้นที่วิชวล ห้ามสลับแค่พื้นหลังแล้วปล่อยวิชวลโทนเดิมค้าง

### Inputs

พื้นยุบลงแบบดินกด ใช้เงาด้านในแทนเงาลอย ขอบมน 18px โฟกัสแล้วขอบเป็น `--taupe` หรือ rim บาง ไม่ใช้กรอบสีสด

### Swatches และ principle chips

วงกลมดินหรือ chip แก้ว แสดงชื่อ token กับค่า hex ใช้ในหน้าโชว์ระบบดีไซน์เท่านั้น ไม่ยัดลงหน้าใช้งานจริง

---

## 7. Visual freedom: ไม่ใช้ภาพอ้างอิง

ระบบนี้อ้างอิงจากตัวอย่างโค้ดและชุดสีเท่านั้น ไม่มีภาพตัวอย่างเป็นข้อกำหนด

### สิ่งที่ล็อกไว้

- Token สีทั้งโหมดสว่างและมืดจากหัวข้อ 2
- ดินด้านอุ่นหม่น แก้วใสหรือฝ้า สีสดอยู่แค่การหักเห
- ขอบมน เงาฟุ้งโทนอุ่น พื้นที่ว่างเยอะ จุดโฟกัสเดียว
- โมชั่นช้า นุ่ม จบนิ่ง

### สิ่งที่ตีความอิสระ

- รูปทรงดิน: ก้อนโค้ง ซุ้ม ทรงกลม คลื่น ชั้นดิน หรืออุปมาอื่น
- รูปทรงแก้ว: ปริซึม แผ่นแก้วโค้ง ฟองแก้ว หรือไม่มีวัตถุแก้วเลย ใช้แค่เส้นแสงหักเหก็ได้
- สื่อ: ภาพ วิดีโอ 3D WebGL shader CSS หรือ typography
- คอมโพซิชัน มุมกล้อง สเกล และระดับความ abstract

### Guardrails แทนภาพอ้างอิง

1. ถ้าถอดสีรุ้งที่ขอบออก งานยังดูเป็นดินนุ่มพรีเมี่ยมอยู่ไหม
2. สีดินหม่นและอุ่น ไม่หวานแบบพาสเทลลูกกวาดใช่ไหม
3. แยกวัสดุชัดไหม ดินด้าน แก้วใส
4. ขอบมนและเงาฟุ้งทุกจุด ไม่มีมุมแหลมหรือเงาคมใน UI ใช่ไหม
5. มีจุดโฟกัสเดียวและพื้นที่ว่างพอไหม
6. โมชั่นนุ่มแบบดินกด ไม่เด้งการ์ตูนใช่ไหม

ข้อควรระวัง: สไตล์นี้หลุดง่ายไปเป็น claymorphism การ์ตูนหรือเว็บพาสเทลทั่วไป ตัวคุมคือสีดินหม่นอุ่น พื้นที่ว่าง และกฎ spectral edge only

---

## 8. Motion system

จังหวะรวม: ช้า นุ่ม มีน้ำหนักแบบดิน ไม่ใช่สปริงเด้ง

| Motion | Use | Timing |
| --- | --- | --- |
| Fade rise | องค์ประกอบเข้าเมื่อเลื่อนถึง | 700 ถึง 900ms ease-out เลื่อนขึ้น 16px |
| Clay press | กดปุ่มหรือการ์ด | ยุบ scale 0.98 ใน 160ms คืนตัว 320ms |
| Hover lift | การ์ดและปุ่มรอง | ยก 4px ใน 500ms พร้อม spectral rim |
| Rim sweep | แสงวิ่งตามขอบแก้ว | 1200ms ครั้งเดียวตอน hover ไม่วนซ้ำ |
| Slow float | รูปทรงดินหรือแก้วใน hero | ลอยขึ้นลง 6 ถึง 10px รอบละ 6 ถึง 8 วินาที |
| Theme transition | สลับขาวดำ | สีและเงาเปลี่ยนพร้อมกัน 600ms |

### Video and motion graphic variants

ตารางนี้เป็นตัวอย่างจังหวะ ไม่ใช่ฉากบังคับ รูปทรงและสื่อตีความอิสระตามหัวข้อ 7

- **Soft rotate**: รูปทรงดินกับแก้วหมุนช้า แสงขอบเปลี่ยนตามมุม
- **Beam through clay**: ลำแสงผ่านช่องระหว่างก้อนดิน แยกเป็นเส้นรุ้งบาง
- **Melt and reform**: ดินยุบตัวช้าแล้วคืนรูป แก้วคงรูปเดิมเป็นจุดยึดสายตา

ทุกโมชั่นต้องมี `prefers-reduced-motion` ปิดการลอยและการหมุน เหลือแค่ fade สั้น

---

## 9. Theme switching

- เริ่มที่โหมดสว่าง Pearl Clay เพราะเป็นโหมดเด่นของสไตล์นี้
- ปุ่มสลับเขียนว่า ขาว / ดำ วางใน nav เสมอ
- สลับพร้อมกันทั้ง token สีดิน วัสดุแก้ว โทนเงา และพื้นที่วิชวล
- โหมดมืดไม่ใช่การกลับสี ดินต้องเปลี่ยนเป็นชาร์โคลและเทาปรมควัน เงาเปลี่ยนเป็นดำลึก
- จำโหมดล่าสุดของผู้ใช้ไว้ ถ้าทำได้

---

## 10. Responsive

| Width | Behavior |
| --- | --- |
| มากกว่า 1024px | Hero สองฝั่ง การ์ด 3 คอลัมน์ |
| 640 ถึง 1024px | Hero เรียงบนล่าง การ์ด 2 คอลัมน์ |
| น้อยกว่า 640px | ตัวหนังสือก่อนวิชวล การ์ด 1 คอลัมน์ nav เหลือ wordmark กับปุ่มสลับโหมด |

บนมือถือ headline ยังต้องใหญ่และมีพื้นที่ว่าง ห้ามยัดวิชวลเต็มจอแล้วเอาตัวหนังสือทับตรงกลาง รัศมีขอบลดได้เล็กน้อยแต่ห้ามกลายเป็นมุมเหลี่ยม

---

## 11. Accessibility

- ตัวหนังสือหลักบนพื้นดินและพื้นหลังต้องผ่าน contrast ระดับ AA
- `--text-muted` ใช้กับตัวหนังสือรองขนาดใหญ่หรือ label เท่านั้น ไม่ใช้กับเนื้อหายาว
- โฟกัสคีย์บอร์ดเห็นชัด ใช้ขอบ `--text` 2px หรือ rim บางบวกเงา ไม่พึ่งสีรุ้งอย่างเดียว
- ปุ่มสลับโหมดบอกสถานะปัจจุบันให้ screen reader
- ถ้าใช้ภาพหรือวิดีโอ alt text บอกวัสดุและแสงสั้นๆ
- โมชั่นทุกแบบเคารพ `prefers-reduced-motion`

---

## 12. Do and do not

### Do

- ใช้ดินด้านอุ่นหม่นเป็นพื้นผิวหลัก แก้วเป็นชั้นลอย
- เว้นพื้นที่ว่างเยอะ ให้จุดหักเหของแสงเด่นจุดเดียว
- ใช้เงาฟุ้งโทนอุ่นในโหมดสว่าง เงาดำลึกในโหมดมืด
- ตีความรูปทรงและสื่ออิสระ โดยยึด token และกฎวัสดุ
- ให้โมชั่นนุ่ม มีน้ำหนัก จบนิ่ง

### Do not

- ห้ามสีพาสเทลหวาน สีลูกกวาด หรือดินสีสดหลายสีแข่งกัน
- ห้ามตัวละครดินปั้น หน้าตา หรือองค์ประกอบการ์ตูน
- ห้ามไล่สีรุ้งเป็นพื้นหลัง พื้นปุ่ม หรือตัวหนังสือ
- ห้ามมุมแหลม เงาคม หรือเส้นขอบหนาใน UI
- ห้ามแก้วเป็นพื้นหลังทั้งหน้าจนกลายเป็น glassmorphism ทั่วไป
- ห้ามก๊อปคอมโพซิชันจากภาพตัวอย่างใดๆ ระบบนี้ไม่มีภาพต้นแบบ

---

## 13. Checklist ก่อนส่งงาน

- [ ] เริ่มที่โหมดสว่าง Pearl Clay สลับไป Smoked Clay ได้ครบทั้งระบบ
- [ ] สีดินหม่นอุ่น ไม่มีพาสเทลหวานหรือสีสดแข่งกัน
- [ ] สีสดอยู่แค่ขอบแก้ว เส้นบาง ลำแสง และ rim ตอน hover
- [ ] ดินด้าน แก้วใส แยกวัสดุชัด
- [ ] ขอบมนทุกองค์ประกอบ UI เงาฟุ้งสามชั้นตามวัสดุ
- [ ] Hero มีจุดโฟกัสเดียว พื้นที่ว่างพอ ตัวหนังสือแยกชัด
- [ ] การ์ดโครงสร้างเดียวกัน พื้นที่วิชวลสัดส่วนเดียวกัน
- [ ] ปุ่มหลักโทนเดียวกับตัวหนังสือ ปุ่มรองเป็นแก้ว ไม่มีปุ่มสีสด
- [ ] โมชั่นช้านุ่ม กดแล้วยุบเล็กน้อย ไม่เด้งการ์ตูน
- [ ] มือถือตัวหนังสือไม่ทับจุดโฟกัส
- [ ] Contrast ผ่าน AA และมี reduced motion
- [ ] งานไม่ได้ก๊อปรูปทรงหรือคอมโพซิชันจากภาพอ้างอิงใดๆ

---

## 14. Example code

```css
:root,
[data-theme="light"] {
  --bg: #F7F3EE;
  --bg-soft: #F1E9E0;
  --clay: #EFE3D6;
  --clay-deep: #E2CDBB;
  --blush: #D9AE9C;
  --taupe: #A68B78;
  --text: #211D1A;
  --text-muted: #7A6F66;
  --glass: rgba(255,255,255,0.55);
  --border: rgba(33,29,26,0.08);
  --shadow-clay: rgba(166,139,120,0.28);
  --spectral: linear-gradient(90deg,
    #FF8A7A, #FFD166, #8CE8C3, #7DD3FC, #C4B5FD);
}

[data-theme="dark"] {
  --bg: #0D0B0A;
  --bg-soft: #141110;
  --clay: #26201D;
  --clay-deep: #332A26;
  --blush: #6E5245;
  --taupe: #8A7668;
  --text: #F5EFE8;
  --text-muted: #A99B8F;
  --glass: rgba(255,255,255,0.08);
  --border: rgba(245,239,232,0.10);
  --shadow-clay: rgba(0,0,0,0.55);
}

body {
  background: var(--bg);
  color: var(--text);
  transition: background 600ms ease, color 600ms ease;
}

.button-primary {
  background: var(--text);
  color: var(--bg);
  border-radius: 999px;
  padding: 14px 28px;
  box-shadow: 0 16px 32px var(--shadow-clay);
  transition: transform 320ms ease;
}
.button-primary:active { transform: scale(0.98); }
```

---

## 15. One-line brief for AI

```text
Build a friendly premium website in Obsidian Clay Glass style, light mode
first with a dark mode in the same system. Reference only the example
code, color tokens, and rules in this file. There is no reference image
to imitate, so interpret the visual form, medium, and composition
freely. Light mode: warm pearl #F7F3EE background, matte cream and muted
blush clay surfaces, near-black warm text, soft warm shadows. Dark mode:
warm near-black #0D0B0A background, charcoal and smoked taupe clay,
pearl text, deep soft shadows. Clay is always matte and muted earthy,
glass is clear or frosted and used as floating layers, and saturated
color appears only as prismatic refraction on glass edges, thin spectral
lines, light beams, and hover rims. Rounded corners everywhere in the
UI, layered soft clay shadows, large English display headline, short
Thai body copy, lots of negative space, one focal point, slow soft
motion with a slight clay press on interaction, and no pastel candy
colors, cartoon clay characters, sharp UI corners, or rainbow fills.
```
