/** The SDK manifest for Down They Go (spec 2026-12-08-down-they-go-design.md). */
import type { GameManifest } from "@emb/game-sdk";

export const manifest: GameManifest = {
  "id": "down-they-go",
  "name": {
    "en": "Down They Go",
    "he": "יורדים למטה"
  },
  "summary": {
    "en": "Pictures travel across the screen. Swipe each to the corner with the same picture, and flick away the ones that match neither.",
    "he": "תמונות נעות על המסך. מחליקים כל אחת אל הפינה שבה אותה תמונה, ומעיפים את אלה שלא מתאימות לאף פינה."
  },
  "credits": {
    "en": "Pictures: Fluent Emoji (Microsoft Corporation), MIT licence",
    "he": "תמונות: Fluent Emoji (Microsoft Corporation), רישיון MIT"
  },
  "version": "1.0.0",
  "sdkVersion": "^2.0.0",
  "entry": "index.js",
  "renderer": "pixi",
  "orientation": [
    "landscape",
    "portrait"
  ],
  "inputs": [
    "touch",
    "mouse",
    "keyboard",
    "gamepad"
  ],
  "maxLevel": 30,
  "ageRange": [
    4,
    16
  ],
  "minutes": 3,
  "capabilities": {
    "modes": [
      "timed",
      "lives",
      "timed_lives"
    ],
    "livesAuto": false,
    "trialWindow": false,
    "practice": true,
    "rng": "seeded",
    "monochrome": true
  },
  "hemisphereNote": {
    "left": {
      "en": "Letters, numbers, cartoons and everyday items on a warm background. Timer: warm digital clock, top right.",
      "he": "אותיות, מספרים, דמויות מצוירות וחפצים יומיומיים על רקע חם. שעון: דיגיטלי חם, למעלה מימין."
    },
    "right": {
      "en": "3D objects, shapes, sports equipment, road signs and arrows on a cool background. Timer: cool bar, top left.",
      "he": "עצמים תלת-ממדיים, צורות, ציוד ספורט, תמרורים וחצים על רקע קר. שעון: פס קר, למעלה משמאל."
    }
  },
  "regionUse": {
    "background": {
      "temperature": "bg_temperature",
      "type": "background"
    },
    "direction": true,
    "targetLocation": true,
    "movement": true,
    "rotation": true
  },
  "recommendedMode": "timed_lives",
  "recommendedDurationS": 180,
  "lifeLossEvents": [
    {
      "id": "pile_full",
      "label": {
        "en": "Three pictures on the pile",
        "he": "שלוש תמונות בערימה"
      }
    }
  ],
  "qualifyingInteraction": "The Tap to start button",
  "paramsSchema": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "category": {
        "type": "string",
        "enum": [
          "auto",
          "flat_objects",
          "objects_3d",
          "cartoon_faces",
          "letters",
          "numbers",
          "operations",
          "shapes",
          "cartoons",
          "sports",
          "road_signs",
          "arrows",
          "everyday"
        ],
        "default": "auto",
        "x-ui": {
          "label": {
            "en": "Pictures",
            "he": "תמונות"
          },
          "help": {
            "en": "Automatic = the picture kinds that go with the hemisphere.",
            "he": "אוטומטי = סוגי התמונות שמתאימים להמיספרה."
          },
          "widget": "select",
          "options": {
            "auto": {
              "en": "Automatic (by hemisphere)",
              "he": "אוטומטי (לפי ההמיספרה)"
            },
            "flat_objects": {
              "en": "2D objects",
              "he": "עצמים דו-ממדיים"
            },
            "objects_3d": {
              "en": "3D objects",
              "he": "עצמים תלת-ממדיים"
            },
            "cartoon_faces": {
              "en": "Cartoon faces",
              "he": "פרצופים מצוירים"
            },
            "letters": {
              "en": "Letters",
              "he": "אותיות"
            },
            "numbers": {
              "en": "Numbers",
              "he": "מספרים"
            },
            "operations": {
              "en": "Arithmetic signs",
              "he": "סימני חשבון"
            },
            "shapes": {
              "en": "Geometric shapes",
              "he": "צורות גאומטריות"
            },
            "cartoons": {
              "en": "Cartoons",
              "he": "דמויות מצוירות"
            },
            "sports": {
              "en": "Sports equipment",
              "he": "ציוד ספורט"
            },
            "road_signs": {
              "en": "Road signs",
              "he": "תמרורים"
            },
            "arrows": {
              "en": "Arrows",
              "he": "חצים"
            },
            "everyday": {
              "en": "Everyday items",
              "he": "חפצים יומיומיים"
            }
          }
        }
      },
      "movement_type": {
        "type": "string",
        "enum": [
          "auto",
          "continuous",
          "intervals",
          "continuous-intervals",
          "intervals-continuous"
        ],
        "default": "auto",
        "x-ui": {
          "label": {
            "en": "Movement",
            "he": "תנועה"
          },
          "help": {
            "en": "Automatic = from the brain region. Intervals: the picture moves in jumps. The two-word types alternate, picture by picture.",
            "he": "אוטומטי = לפי אזור המוח. בקפיצות: התמונה נעה בדילוגים. בסוגים הכפולים התנועה מתחלפת מתמונה לתמונה."
          },
          "widget": "select",
          "options": {
            "auto": {
              "en": "Automatic",
              "he": "אוטומטי"
            },
            "continuous": {
              "en": "Continuous",
              "he": "רציפה"
            },
            "intervals": {
              "en": "Intervals",
              "he": "בקפיצות"
            },
            "continuous-intervals": {
              "en": "Continuous, then intervals",
              "he": "רציפה, ואז בקפיצות"
            },
            "intervals-continuous": {
              "en": "Intervals, then continuous",
              "he": "בקפיצות, ואז רציפה"
            }
          }
        }
      },
      "bg_temperature": {
        "type": "string",
        "enum": [
          "auto",
          "warm",
          "cold"
        ],
        "default": "auto",
        "x-ui": {
          "label": {
            "en": "Background colours",
            "he": "צבעי הרקע"
          },
          "widget": "segmented",
          "options": {
            "auto": {
              "en": "By side",
              "he": "לפי הצד"
            },
            "warm": {
              "en": "Warm",
              "he": "חמים"
            },
            "cold": {
              "en": "Cool",
              "he": "קרים"
            }
          }
        }
      },
      "background": {
        "type": "string",
        "enum": [
          "solid",
          "textured"
        ],
        "default": "solid",
        "x-ui": {
          "label": {
            "en": "Background",
            "he": "רקע"
          },
          "widget": "segmented",
          "options": {
            "solid": {
              "en": "Plain",
              "he": "אחיד"
            },
            "textured": {
              "en": "Patterned",
              "he": "עם דוגמה"
            }
          }
        }
      },
      "no_match": {
        "type": "boolean",
        "default": true,
        "x-ui": {
          "label": {
            "en": "Pictures that match neither side",
            "he": "תמונות שאינן מתאימות לאף צד"
          },
          "help": {
            "en": "From level 2. They must be flicked away along the lane.",
            "he": "מרמה 2. יש להעיף אותן לאורך המסלול."
          }
        }
      },
      "colour_variants": {
        "type": "boolean",
        "default": true,
        "x-ui": {
          "label": {
            "en": "Same picture in another colour",
            "he": "אותה תמונה בצבע אחר"
          },
          "help": {
            "en": "From level 11, counts as matching neither side. Only for shapes, arrows, letters, numbers, signs and flat objects; never in black and white.",
            "he": "מרמה 11, נחשבת כלא מתאימה לאף צד. רק בצורות, חצים, אותיות, מספרים, תמרורים וחפצים שטוחים; לא בשחור-לבן."
          }
        }
      }
    }
  },
  "metrics": [
    {
      "key": "accuracy",
      "label": {
        "en": "Sorted correctly",
        "he": "מוינו נכון"
      },
      "unit": "ratio",
      "lowerIsBetter": false,
      "skills": [
        "visual_discrimination",
        "selective_attention"
      ]
    },
    {
      "key": "rt_spread_ms",
      "label": {
        "en": "Spread of the response time",
        "he": "פיזור זמן התגובה"
      },
      "unit": "ms",
      "lowerIsBetter": true,
      "skills": [
        "reaction_time"
      ]
    },
    {
      "key": "wrong_side_rate",
      "label": {
        "en": "Swiped to the other picture",
        "he": "הוחלקו אל התמונה השנייה"
      },
      "unit": "ratio",
      "lowerIsBetter": true,
      "skills": [
        "visual_discrimination"
      ]
    },
    {
      "key": "false_sort_rate",
      "label": {
        "en": "Sorted a picture that matched neither",
        "he": "מוינה תמונה שלא התאימה לאף צד"
      },
      "unit": "ratio",
      "lowerIsBetter": true,
      "skills": [
        "inhibition"
      ]
    },
    {
      "key": "colour_slip_rate",
      "label": {
        "en": "Sorted the same picture in another colour",
        "he": "מוינה אותה תמונה בצבע אחר"
      },
      "unit": "ratio",
      "lowerIsBetter": true,
      "skills": [
        "selective_attention"
      ]
    },
    {
      "key": "wrong_flick_rate",
      "label": {
        "en": "Flicked away a picture that matched",
        "he": "הועפה תמונה שהתאימה"
      },
      "unit": "ratio",
      "lowerIsBetter": true
    },
    {
      "key": "missed_rate",
      "label": {
        "en": "Not dealt with in time",
        "he": "לא טופלו בזמן"
      },
      "unit": "ratio",
      "lowerIsBetter": true,
      "skills": [
        "reaction_time"
      ]
    },
    {
      "key": "left_accuracy",
      "label": {
        "en": "Correct, match on the left",
        "he": "נכון, ההתאמה משמאל"
      },
      "unit": "ratio",
      "lowerIsBetter": false
    },
    {
      "key": "right_accuracy",
      "label": {
        "en": "Correct, match on the right",
        "he": "נכון, ההתאמה מימין"
      },
      "unit": "ratio",
      "lowerIsBetter": false
    },
    {
      "key": "up_accuracy",
      "label": {
        "en": "Correct, match above",
        "he": "נכון, ההתאמה למעלה"
      },
      "unit": "ratio",
      "lowerIsBetter": false
    },
    {
      "key": "down_accuracy",
      "label": {
        "en": "Correct, match below",
        "he": "נכון, ההתאמה למטה"
      },
      "unit": "ratio",
      "lowerIsBetter": false
    },
    {
      "key": "left_rt_ms",
      "label": {
        "en": "Response time, match on the left",
        "he": "זמן תגובה, ההתאמה משמאל"
      },
      "unit": "ms",
      "lowerIsBetter": true
    },
    {
      "key": "right_rt_ms",
      "label": {
        "en": "Response time, match on the right",
        "he": "זמן תגובה, ההתאמה מימין"
      },
      "unit": "ms",
      "lowerIsBetter": true
    },
    {
      "key": "up_rt_ms",
      "label": {
        "en": "Response time, match above",
        "he": "זמן תגובה, ההתאמה למעלה"
      },
      "unit": "ms",
      "lowerIsBetter": true
    },
    {
      "key": "down_rt_ms",
      "label": {
        "en": "Response time, match below",
        "he": "זמן תגובה, ההתאמה למטה"
      },
      "unit": "ms",
      "lowerIsBetter": true
    },
    {
      "key": "piles",
      "label": {
        "en": "Times the pile filled",
        "he": "מספר הפעמים שהערימה התמלאה"
      },
      "unit": "count",
      "lowerIsBetter": true
    },
    {
      "key": "sorted_per_minute",
      "label": {
        "en": "Sorted correctly per minute",
        "he": "מיונים נכונים בדקה"
      },
      "unit": "count",
      "lowerIsBetter": false,
      "skills": [
        "reaction_time"
      ]
    },
    {
      "key": "stray_taps",
      "label": {
        "en": "Taps that were not a swipe",
        "he": "הקשות שלא היו החלקה"
      },
      "unit": "count",
      "lowerIsBetter": true
    },
    {
      "key": "best_streak",
      "label": {
        "en": "Best streak",
        "he": "רצף הצלחות"
      },
      "unit": "count",
      "lowerIsBetter": false
    },
    {
      "key": "highest_level",
      "label": {
        "en": "Highest level",
        "he": "השלב הגבוה ביותר"
      },
      "unit": "count",
      "lowerIsBetter": false
    }
  ],
  "assetPacks": {
    "warm": "packs/warm/pack.json",
    "cold": "packs/cold/pack.json",
    "shared": "packs/shared/pack.json"
  },
  "taxonomy": {
    "skills": [
      "visual_discrimination",
      "inhibition",
      "reaction_time",
      "selective_attention"
    ],
    "regions": []
  },
  "sizeBytes": {
    "core": 0,
    "warm": 0,
    "cold": 0
  }
};
