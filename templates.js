/* Ready-made note scenes (control/scene/SPEC.md). "$text" is the note's words. Each stays under ~2 KB. */
(function (root) {
  'use strict';
  root.TNTemplates = [
    { id: 'goodnight-moon', name: 'Moon rise', emoji: '🌙', scene:
      {"v":1,"seed":3,"dur":7,
       "sky":[{"t":0,"top":"#1a1440","bottom":"#d9775a"},{"t":5,"top":"#070b24","bottom":"#1d2350","ease":"inout"}],
       "ground":{"y":214,"color":"#0e1226"},
       "items":[
        {"shape":"circle","size":1.5,"color":"#ffffff","copies":{"n":40,"x":[0,320],"y":[0,170],"size":[0.8,1.8]},"twinkle":2.5,"show":[2]},
        {"shape":"moon","size":30,"color":"#f6f0c8","x":230,"keys":[{"t":0,"y":250},{"t":5,"y":70,"ease":"out"}]},
        {"shape":"cloud","size":28,"color":"#2b2f55","y":150,"keys":[{"t":0,"x":-40},{"t":7,"x":120}]},
        {"shape":"text","say":"$text","font":"auto","x":110,"y":160,"w":200,"h":50,"color":"#fdf6e3","show":[2.5],"type":0.06}
       ]} },

    { id: 'geology-rocks', name: 'Rocks pile up', emoji: '🪨', scene:
      {"v":1,"seed":11,"dur":9,
       "sky":{"top":"#9fd3f0","bottom":"#e9f4f7"},
       "ground":{"y":224,"color":"#7a5a3c"},
       "items":[
        {"emit":{"shape":"rock","start":0.8,"stop":7,"rate":14,"max":110,"x":[30,290],"y":[-20,-10],"vx":[-15,15],"vy":[20,60],"size":[5,11],"colors":["#8b8178","#6f665e","#a89c8f","#b07a52","#5d6b75"],"gravity":420,"spin":[-120,120],"pile":true}},
        {"shape":"text","say":"$text","font":"auto","x":160,"y":16,"w":290,"h":80,"color":"#1d2a3a","shadow":"#ffffff","type":0.04}
       ],
       "tap":{"burst":{"shape":"rock","count":6,"speed":[60,160],"angle":[200,340],"size":[4,9],"colors":["#8b8178","#a89c8f"],"gravity":420,"pile":true}}} },

    { id: 'hearts-rise', name: 'Hearts', emoji: '💗', scene:
      {"v":1,"seed":5,"dur":6,
       "sky":{"top":"#2a0f2e","bottom":"#5c1a3f"},
       "items":[
        {"emit":{"shape":"heart","start":0,"stop":30,"rate":5,"x":[20,300],"y":[250,258],"vx":[-12,12],"vy":[-70,-40],"size":[5,10],"colors":["#ff4d7a","#ff8fab","#ffc2d1","#e63973"],"gravity":-6,"life":6,"fade":true}},
        {"shape":"heart","size":28,"color":"#ff4d7a","x":160,"y":166,"keys":[{"t":0,"size":0},{"t":1.2,"size":28,"ease":"back"}],"bob":{"amp":4,"period":2.4}},
        {"shape":"text","say":"$text","font":"auto","x":160,"y":22,"w":290,"h":84,"color":"#fff0f5","shadow":"#3a0d26","type":0.04}
       ],
       "tap":{"burst":{"shape":"heart","count":8,"speed":[60,140],"size":[4,8],"colors":["#ff4d7a","#ffc2d1"],"life":1.5,"fade":true}}} },

    { id: 'confetti', name: 'Confetti', emoji: '🎉', scene:
      {"v":1,"seed":9,"dur":6,
       "sky":{"top":"#1b1f4b","bottom":"#3a2a6e"},
       "items":[
        {"emit":{"shape":"tri","at":[0.3],"count":45,"x":[150,170],"y":[205,215],"speed":[180,330],"angle":[215,325],"size":[3,5],"colors":["#ff4d7a","#ffd23f","#4db8ff","#50d278","#b07cff"],"spin":[-400,400],"gravity":260,"drag":0.6,"life":5,"fade":true}},
        {"emit":{"shape":"circle","at":[0.3,1.6],"count":22,"x":[150,170],"y":[205,215],"speed":[150,300],"angle":[220,320],"size":[2,3],"colors":["#ff4d7a","#ffd23f","#4db8ff","#50d278"],"gravity":260,"drag":0.6,"life":5,"fade":true}},
        {"shape":"text","say":"$text","font":"auto","x":160,"y":24,"w":290,"h":84,"color":"#ffffff","shadow":"#14102e","show":[0.6]}
       ],
       "tap":{"burst":{"shape":"star","count":14,"speed":[80,220],"size":[3,6],"colors":["#ffd23f","#ff4d7a","#4db8ff"],"spin":[-300,300],"gravity":200,"drag":0.5,"life":2.5,"fade":true}}} },

    { id: 'snow', name: 'Snow', emoji: '❄️', scene:
      {"v":1,"seed":21,"dur":10,
       "sky":{"top":"#0d1b33","bottom":"#3c5a80"},
       "ground":{"y":226,"color":"#e8eef6"},
       "items":[
        {"shape":"circle","size":1,"color":"#cfe0ff","copies":{"n":25,"x":[0,320],"y":[0,120],"size":[0.6,1.4]},"twinkle":3},
        {"shape":"moon","size":16,"color":"#f2f0dc","x":270,"y":44},
        {"shape":"tri","size":26,"color":"#1f4a3a","x":56,"y":196},
        {"shape":"tri","size":18,"color":"#2a6150","x":92,"y":206},
        {"emit":{"shape":"circle","start":0,"stop":30,"rate":14,"max":150,"x":[0,320],"y":[-8,-4],"vx":[-10,10],"vy":[22,42],"size":[1.5,3.2],"colors":["#ffffff","#eaf2ff"],"pile":true}},
        {"shape":"text","say":"$text","font":"auto","x":175,"y":96,"w":250,"h":80,"color":"#ffffff","shadow":"#0d1b33","type":0.05}
       ],
       "tap":{"burst":{"shape":"star","count":8,"speed":[30,90],"size":[2,4],"colors":["#ffffff","#cfe0ff"],"spin":[-200,200],"life":1.4,"fade":true}}} },

    { id: 'good-morning', name: 'Sunrise', emoji: '🌅', scene:
      {"v":1,"seed":4,"dur":7,
       "sky":[{"t":0,"top":"#14163a","bottom":"#5b3a6b"},{"t":3,"top":"#ff9a76","bottom":"#ffd59e","ease":"inout"},{"t":6,"top":"#7cc4f2","bottom":"#d7f0ff","ease":"inout"}],
       "ground":{"y":200,"color":"#4f8a4b"},
       "items":[
        {"shape":"sun","size":34,"color":"#ffd23f","x":80,"spin":12,"keys":[{"t":0,"y":250},{"t":5,"y":82,"ease":"out"}]},
        {"shape":"cloud","size":24,"color":"#ffffff","y":64,"keys":[{"t":0,"x":360},{"t":7,"x":220}]},
        {"shape":"cloud","size":16,"color":"#f4f7ff","y":110,"keys":[{"t":0,"x":-30},{"t":7,"x":70}]},
        {"shape":"flower","size":12,"color":"#ff8fab","x":250,"y":212,"keys":[{"t":2,"size":0},{"t":3.5,"size":12,"ease":"back"}]},
        {"shape":"flower","size":9,"color":"#b07cff","x":282,"y":220,"keys":[{"t":2.6,"size":0},{"t":4,"size":9,"ease":"back"}]},
        {"shape":"text","say":"$text","font":"auto","x":200,"y":130,"w":220,"h":64,"color":"#3a2a1a","shadow":"#fff6e0","show":[2],"type":0.05}
       ]} },

    { id: 'fireworks', name: 'Fireworks', emoji: '🎆', scene:
      {"v":1,"seed":7,"dur":7,"loop":true,
       "sky":{"top":"#05061a","bottom":"#1b1640"},
       "items":[
        {"shape":"circle","size":1,"color":"#ffffff","copies":{"n":30,"x":[0,320],"y":[0,200],"size":[0.6,1.3]},"twinkle":2},
        {"emit":{"shape":"circle","at":[0.4,4.1],"count":34,"x":90,"y":80,"speed":[40,115],"size":[1.6,2.6],"colors":["#ff4d7a","#ffc2d1"],"gravity":55,"drag":0.8,"life":1.8,"fade":true}},
        {"emit":{"shape":"star","at":[1.3,4.9],"count":28,"x":220,"y":64,"speed":[40,105],"size":[2,3.5],"colors":["#ffd23f","#fff3b0"],"gravity":55,"drag":0.8,"spin":[-200,200],"life":1.8,"fade":true}},
        {"emit":{"shape":"circle","at":[2.2,5.6],"count":34,"x":160,"y":110,"speed":[45,125],"size":[1.6,2.6],"colors":["#4db8ff","#b07cff","#ffffff"],"gravity":55,"drag":0.8,"life":1.8,"fade":true}},
        {"shape":"text","say":"$text","font":"auto","x":160,"y":178,"w":296,"h":56,"color":"#ffffff","shadow":"#000000"}
       ],
       "tap":{"burst":{"shape":"circle","count":30,"speed":[40,120],"size":[1.6,2.6],"colors":["#ff4d7a","#ffd23f","#4db8ff","#50d278"],"gravity":55,"drag":0.8,"life":1.6,"fade":true}}} },
  ];
})(typeof globalThis !== 'undefined' ? globalThis : this);
